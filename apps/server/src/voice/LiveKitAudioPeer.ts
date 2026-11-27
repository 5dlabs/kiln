import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
} from "@livekit/rtc-node";
import { elevenRoomSampleRate } from "./ElevenRoomUpstream.ts";

const RATE = elevenRoomSampleRate;
/** 90 seconds of 24 kHz mono PCM, matching the client's maximum response limit. */
const MAX_QUEUED_SAMPLES = RATE * 90;
const SOURCE_QUEUE_SIZE_MS = 1_000;

export interface LiveKitAudioPeer {
  /** Enqueues PCM16 samples for playout, returning the active media generation or null on backpressure/stop. */
  readonly publish: (samples: Int16Array) => number | null;
  /** Clears queued output audio immediately and returns estimated played milliseconds for the cleared generation. */
  readonly clear: () => number;
  /** Resolves true once all audio queued for `generation` finishes playing out uninterrupted, or false if cleared/stopped. */
  readonly waitForPlayout: (generation: number) => Promise<boolean>;
  readonly stop: () => Promise<void>;
}

export async function openLiveKitAudioPeer(input: {
  readonly url: string;
  readonly token: string;
  readonly participant: string;
  readonly inputTrack: string;
  readonly outputTrack: string;
  readonly signal: AbortSignal;
  readonly onInput: (samples: Int16Array) => void;
  readonly onEnd: () => void;
}): Promise<LiveKitAudioPeer> {
  input.signal.throwIfAborted();
  const room = new Room();
  const source = new AudioSource(RATE, 1, SOURCE_QUEUE_SIZE_MS);
  const outputTrack = LocalAudioTrack.createAudioTrack(input.outputTrack, source);

  let stopped = false;
  let mediaGeneration = 0;
  let stream: AudioStream | undefined;
  let capture: Promise<void> | undefined;
  let teardown: Promise<void> | undefined;

  const queue: Array<{ readonly generation: number; readonly samples: Int16Array }> = [];
  let pendingSamples = 0;
  let enqueuedSamples = 0;
  let pumping = false;
  let pumpPromise: Promise<void> | undefined;
  const idleWaiters = new Set<() => void>();

  const notifyIdleWaiters = () => {
    for (const resolve of idleWaiters) resolve();
    idleWaiters.clear();
  };

  const waitUntilJsQueueEmpty = () => {
    if (!pumping && queue.length === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      idleWaiters.add(resolve);
    });
  };

  const clear = () => {
    const nativeQueuedMs = Number.isFinite(source.queuedDuration) ? source.queuedDuration : 0;
    const submittedSamples = Math.max(0, enqueuedSamples - pendingSamples);
    const playedMs = Math.max(0, Math.floor((submittedSamples / RATE) * 1000 - nativeQueuedMs));
    mediaGeneration++;
    queue.length = 0;
    pendingSamples = 0;
    enqueuedSamples = 0;
    source.clearQueue();
    notifyIdleWaiters();
    return playedMs;
  };

  const stop = () => {
    if (teardown) return teardown;
    stopped = true;
    clear();
    input.signal.removeEventListener("abort", abort);
    teardown = (async () => {
      await stream?.cancel().catch(() => undefined);
      await room.disconnect().catch(() => undefined);
      await Promise.allSettled([capture, pumpPromise]);
      await Promise.allSettled([outputTrack.close(), source.close()]);
    })();
    return teardown;
  };

  const end = () => {
    if (stopped) return;
    void stop();
    input.onEnd();
  };

  const abort = () => void stop();
  input.signal.addEventListener("abort", abort, { once: true });

  const isStopped = () => stopped;
  const isGenerationActive = (generation: number) => !stopped && mediaGeneration === generation;

  const startPump = () => {
    if (pumping || stopped) return;
    pumping = true;
    pumpPromise = (async () => {
      try {
        while (!isStopped() && queue.length > 0) {
          const item = queue.shift()!;
          pendingSamples = Math.max(0, pendingSamples - item.samples.length);
          if (item.generation !== mediaGeneration) continue;
          await source.captureFrame(new AudioFrame(item.samples, RATE, 1, item.samples.length));
        }
      } catch {
        end();
      } finally {
        pumping = false;
        notifyIdleWaiters();
      }
    })();
  };

  room.on(RoomEvent.Disconnected, end);
  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    if (participant.identity === input.participant) end();
  });
  room.on(RoomEvent.TrackUnpublished, (publication, participant) => {
    if (participant.identity === input.participant && publication.name === input.inputTrack) end();
  });
  room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
    if (
      stopped ||
      stream ||
      participant.identity !== input.participant ||
      publication.name !== input.inputTrack ||
      track.kind !== TrackKind.KIND_AUDIO
    )
      return;
    stream = new AudioStream(track, { sampleRate: RATE, numChannels: 1 });
    capture = (async () => {
      for await (const frame of stream) {
        if (stopped) break;
        input.onInput(frame.data);
      }
    })().catch(end);
  });

  const waitForAbort = () =>
    new Promise<never>((_, reject) => {
      if (input.signal.aborted) {
        reject(new Error("LiveKit room connect aborted."));
        return;
      }
      input.signal.addEventListener(
        "abort",
        () => reject(new Error("LiveKit room connect aborted.")),
        {
          once: true,
        },
      );
    });

  try {
    await Promise.race([
      room.connect(input.url, input.token, { autoSubscribe: true, dynacast: false }),
      waitForAbort(),
    ]);
    input.signal.throwIfAborted();
    if (stopped) throw new Error("LiveKit room closed during startup.");
    const options = new TrackPublishOptions();
    options.source = TrackSource.SOURCE_MICROPHONE;
    await Promise.race([room.localParticipant?.publishTrack(outputTrack, options), waitForAbort()]);
    if (stopped) throw new Error("LiveKit room closed during startup.");
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    publish(samples: Int16Array) {
      if (stopped) return null;
      if (samples.length === 0) return mediaGeneration;
      if (pendingSamples + samples.length > MAX_QUEUED_SAMPLES) {
        end();
        return null;
      }
      // AudioFrame reads the underlying ArrayBuffer from offset 0, so always pass an unshared view.
      const owned =
        samples.byteOffset === 0 && samples.byteLength === samples.buffer.byteLength
          ? samples
          : samples.slice();
      const generation = mediaGeneration;
      queue.push({ generation, samples: owned });
      pendingSamples += owned.length;
      enqueuedSamples += owned.length;
      startPump();
      return generation;
    },
    clear,
    async waitForPlayout(generation: number) {
      while (isGenerationActive(generation)) {
        if (pumping || queue.length > 0) {
          await waitUntilJsQueueEmpty();
          continue;
        }
        try {
          await source.waitForPlayout();
        } catch {
          return false;
        }
        if (!isGenerationActive(generation)) return false;
        if (!pumping && queue.length === 0) return true;
      }
      return false;
    },
    stop,
  };
}
