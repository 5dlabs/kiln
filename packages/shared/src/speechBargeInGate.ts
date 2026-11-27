/**
 * Speech-confirmed barge-in gate for assistant playback.
 * Manual Stop must NEVER pass through this gate.
 */

export interface SpeechBargeInFrameFeatures {
  readonly rms: number;
  readonly peak: number;
  readonly crestFactor: number;
  readonly zcrHz: number;
  readonly voiceBandRatio: number;
  readonly spectralFlatness: number;
  readonly peakToMean: number;
  readonly echoCorrelation: number;
  readonly refRms: number;
  readonly noiseFloorRms: number;
  readonly voicedCandidate: boolean;
}

export interface SpeechBargeInDecision {
  readonly triggered: boolean;
  readonly voicedCandidate: boolean;
  readonly confirmedMs: number;
  readonly onsetToTriggerMs: number | null;
  readonly features: SpeechBargeInFrameFeatures;
}

export interface SpeechBargeInGateOptions {
  readonly sampleRate?: number;
  /** Minimum consecutive/integrated voiced speech duration before cutting playback. */
  readonly confirmMs?: number;
  /** Minimum RMS level for voiced speech candidate. */
  readonly minVoiceRms?: number;
  /** Minimum ratio above adaptive noise floor RMS. */
  readonly snrFactor?: number;
  /** Maximum crest factor before treating frame as sharp impulse/click. */
  readonly maxImpulseCrest?: number;
  /** Minimum fraction of energy in speech band (160–3000 Hz) vs full probe band. */
  readonly minVoiceBandRatio?: number;
  /** Maximum spectral flatness in voice band (lower = stronger harmonics/formants). */
  readonly maxSpectralFlatness?: number;
  /** Minimum harmonic/formant peak-to-mean ratio in voice band. */
  readonly minPeakToMean?: number;
  /** Normalized correlation threshold above which mic audio is treated as playback echo. */
  readonly echoCorrelationThreshold?: number;
  /** Required mic-to-ref RMS multiplier when moderate echo correlation is present. */
  readonly echoEnergyMargin?: number;
}

const VOICE_BINS_HZ = [160, 220, 320, 480, 700, 1000, 1450, 2100, 3000] as const;
const HIGH_BINS_HZ = [4500, 6500, 9000] as const;
const EPS = 1e-9;

function goertzelPower(samples: Float32Array, sampleRate: number, freqHz: number): number {
  const n = samples.length;
  if (n === 0 || freqHz >= sampleRate / 2) return 0;
  const omega = (2 * Math.PI * freqHz) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    // Hann window reduces spectral leakage for short 20ms frames.
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1 || 1)));
    s0 = samples[i]! * w + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.max(0, power) / (n * n);
}

function normalizedEchoCorrelation(mic: Float32Array, ref: Float32Array): number {
  const n = Math.min(mic.length, ref.length);
  if (n < 32) return 0;
  let micMean = 0;
  let refMean = 0;
  for (let i = 0; i < n; i++) {
    micMean += mic[i]!;
    refMean += ref[i]!;
  }
  micMean /= n;
  refMean /= n;

  let micVar = 0;
  let refVar = 0;
  for (let i = 0; i < n; i++) {
    const dm = mic[i]! - micMean;
    const dr = ref[i]! - refMean;
    micVar += dm * dm;
    refVar += dr * dr;
  }
  const denom = Math.sqrt(micVar * refVar);
  if (denom < EPS) return 0;

  // Check small acoustic-path lags (0..24 samples, step 2) to catch delayed speaker-to-mic bleed.
  let maxAbsCorr = 0;
  const maxLag = Math.min(24, Math.floor(n / 4));
  for (let lag = 0; lag <= maxLag; lag += 2) {
    let dot = 0;
    const len = n - lag;
    for (let i = 0; i < len; i++) {
      dot += (mic[i + lag]! - micMean) * (ref[i]! - refMean);
    }
    const corr = Math.abs(dot) / (denom * (len / n));
    if (corr > maxAbsCorr) maxAbsCorr = corr;
  }
  return Math.min(1, maxAbsCorr);
}

export interface SpeechBargeInGate {
  readonly process: (
    micFrame: Float32Array,
    playbackRefFrame?: Float32Array,
  ) => SpeechBargeInDecision;
  readonly reset: () => void;
  readonly hasObservedFrames: () => boolean;
  readonly isConfirmed: () => boolean;
}

export function createSpeechBargeInGate(options: SpeechBargeInGateOptions = {}): SpeechBargeInGate {
  const sampleRate = options.sampleRate ?? 24_000;
  const confirmMs = options.confirmMs ?? 140;
  const minVoiceRms = options.minVoiceRms ?? 0.018;
  const snrFactor = options.snrFactor ?? 2.2;
  const maxImpulseCrest = options.maxImpulseCrest ?? 5.8;
  const minVoiceBandRatio = options.minVoiceBandRatio ?? 0.62;
  const maxSpectralFlatness = options.maxSpectralFlatness ?? 0.62;
  const minPeakToMean = options.minPeakToMean ?? 2.05;
  const echoCorrelationThreshold = options.echoCorrelationThreshold ?? 0.55;
  const echoEnergyMargin = options.echoEnergyMargin ?? 1.65;

  let noiseFloorRms = 0.005;
  let confirmedMs = 0;
  let onsetElapsedMs = 0;
  let inOnset = false;
  let triggered = false;
  let observedFrames = 0;

  const reset = () => {
    confirmedMs = 0;
    onsetElapsedMs = 0;
    inOnset = false;
    triggered = false;
    observedFrames = 0;
    noiseFloorRms = 0.005;
  };

  const process = (
    micFrame: Float32Array,
    playbackRefFrame?: Float32Array,
  ): SpeechBargeInDecision => {
    observedFrames++;
    const n = micFrame.length;
    const frameMs = n > 0 ? (n / sampleRate) * 1000 : 20;

    let sumSq = 0;
    let peak = 0;
    let crossings = 0;
    let prev = n > 0 ? micFrame[0]! : 0;
    for (let i = 0; i < n; i++) {
      const sample = micFrame[i]!;
      sumSq += sample * sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
      if (i > 0 && ((prev >= 0 && sample < 0) || (prev < 0 && sample >= 0))) {
        crossings++;
      }
      prev = sample;
    }
    const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
    const crestFactor = rms > EPS ? peak / rms : 0;
    const zcrHz = n > 1 ? (crossings / (n / sampleRate)) * 0.5 : 0;

    let refRms = 0;
    if (playbackRefFrame && playbackRefFrame.length > 0) {
      let refSq = 0;
      for (let i = 0; i < playbackRefFrame.length; i++) {
        const s = playbackRefFrame[i]!;
        refSq += s * s;
      }
      refRms = Math.sqrt(refSq / playbackRefFrame.length);
    }
    const echoCorrelation =
      refRms >= 0.003 && playbackRefFrame
        ? normalizedEchoCorrelation(micFrame, playbackRefFrame)
        : 0;

    let voiceEnergy = 0;
    let maxVoiceBin = 0;
    let logSumVoice = 0;
    for (const freq of VOICE_BINS_HZ) {
      const p = goertzelPower(micFrame, sampleRate, freq);
      voiceEnergy += p;
      if (p > maxVoiceBin) maxVoiceBin = p;
      logSumVoice += Math.log(p + EPS);
    }
    let highEnergy = 0;
    for (const freq of HIGH_BINS_HZ) {
      highEnergy += goertzelPower(micFrame, sampleRate, freq);
    }

    const meanVoiceBin = voiceEnergy / VOICE_BINS_HZ.length;
    const geomMeanVoiceBin = Math.exp(logSumVoice / VOICE_BINS_HZ.length);
    const spectralFlatness = meanVoiceBin > EPS ? geomMeanVoiceBin / meanVoiceBin : 1;
    const peakToMean = meanVoiceBin > EPS ? maxVoiceBin / meanVoiceBin : 0;
    const voiceBandRatio =
      voiceEnergy + highEnergy > EPS ? voiceEnergy / (voiceEnergy + highEnergy) : 0;

    const isEcho =
      refRms >= 0.003 &&
      (echoCorrelation >= echoCorrelationThreshold ||
        (echoCorrelation >= 0.32 && rms <= refRms * echoEnergyMargin));
    const isImpulse = crestFactor > maxImpulseCrest && !inOnset;
    const aboveFloor = rms >= Math.max(minVoiceRms, noiseFloorRms * snrFactor);
    const spectralVoiced =
      voiceBandRatio >= minVoiceBandRatio &&
      spectralFlatness <= maxSpectralFlatness &&
      peakToMean >= minPeakToMean &&
      zcrHz >= 75 &&
      zcrHz <= 4200;

    const voicedCandidate = !isEcho && !isImpulse && aboveFloor && spectralVoiced;

    // Track stationary noise floor slowly when frame does not look like voiced speech.
    if (!voicedCandidate && !isEcho && rms < 0.25) {
      const alpha = rms < noiseFloorRms ? 0.15 : 0.05;
      noiseFloorRms = noiseFloorRms * (1 - alpha) + rms * alpha;
    }

    let onsetToTriggerMs: number | null = null;
    if (voicedCandidate) {
      if (!inOnset) {
        inOnset = true;
        onsetElapsedMs = 0;
      }
      onsetElapsedMs += frameMs;
      confirmedMs += frameMs;
      if (!triggered && confirmedMs >= confirmMs) {
        triggered = true;
        onsetToTriggerMs = Math.round(onsetElapsedMs);
      }
    } else if (inOnset) {
      // Allow brief unvoiced consonant gap (<= 1 frame) without immediately losing onset,
      // while rejecting isolated clicks or noise bursts quickly.
      const decay = aboveFloor && !isEcho ? frameMs * 0.5 : frameMs * 1.6;
      confirmedMs = Math.max(0, confirmedMs - decay);
      onsetElapsedMs += frameMs;
      if (confirmedMs === 0) {
        inOnset = false;
        onsetElapsedMs = 0;
      }
    }

    return {
      triggered,
      voicedCandidate,
      confirmedMs,
      onsetToTriggerMs,
      features: {
        rms,
        peak,
        crestFactor,
        zcrHz,
        voiceBandRatio,
        spectralFlatness,
        peakToMean,
        echoCorrelation,
        refRms,
        noiseFloorRms,
        voicedCandidate,
      },
    };
  };

  return {
    process,
    reset,
    hasObservedFrames: () => observedFrames > 0,
    isConfirmed: () => triggered,
  };
}
