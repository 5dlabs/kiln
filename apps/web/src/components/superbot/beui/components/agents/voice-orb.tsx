import { type ComponentProps, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SPRING_GLIDE } from "../../lib/ease";
import { useMessages } from "../../lib/i18n";
import {
  type MotionValue,
  isMotionValue,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "../../lib/motion";
import { cn } from "../../lib/utils";
import { createOrbRenderer } from "./voice-orb/renderer";

const voiceOrbMessages = {
  unavailable: "WebGL unavailable",
};

export type VoiceOrbMessages = typeof voiceOrbMessages;

export type VoiceOrbProps = Omit<ComponentProps<"div">, "children" | "onError"> & {
  /** Normalized activity, from 0 to 1. A MotionValue avoids React render loops. */
  activity?: (number | MotionValue<number>) | undefined;
  /** Optional caller-owned audio analyser. The component never requests a microphone. */
  analyser?: (AnalyserNode | null) | undefined;
  /** Base pigment, highlight and shadow, as #RGB or #RRGGBB hex colors. */
  colors?: readonly [string, string, string] | undefined;
  /** Pause the material while keeping the current surface visible. */
  active?: boolean | undefined;
  speed?: number | undefined;
  onError?: ((error: Error) => void) | undefined;
  /** Override any built-in string. */
  labels?: Partial<VoiceOrbMessages> | undefined;
};

const DEFAULT_COLORS = ["#e8754d", "#ffe0ac", "#346b52"] as const;
const level = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

/** A grainy liquid sphere whose surface and silhouette respond to voice activity. */
export function VoiceOrb({
  activity = 0,
  analyser = null,
  colors = DEFAULT_COLORS,
  active = true,
  speed = 1,
  onError,
  className,
  style,
  "aria-label": label,
  labels,
  ...props
}: VoiceOrbProps) {
  const t = useMessages("voiceOrb", voiceOrbMessages, labels);
  const reducedMotion = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof createOrbRenderer> | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const target = useMotionValue(0);
  const smooth = useSpring(target, SPRING_GLIDE);
  const transform = useTransform(
    smooth,
    (value) =>
      `translate3d(0, ${-value * 2}px, 0) scale(${1 + value * 0.04}, ${1 - value * 0.018})`,
  );
  const latest = useRef({
    activity,
    analyser,
    colors,
    active,
    speed,
    reducedMotion,
    onError,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the imperative WebGL orb renderer snapshot and spring target in step with React props.
  useLayoutEffect(() => {
    latest.current = {
      activity,
      analyser,
      colors,
      active,
      speed,
      reducedMotion,
      onError,
    };
    const value =
      active && !reducedMotion ? level(isMotionValue(activity) ? activity.get() : activity) : 0;
    if (reducedMotion) {
      smooth.jump(0);
      target.set(0);
    } else target.set(value);
    renderer.current?.requestDraw();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to external MotionValue activity changes to redraw the WebGL canvas while mounted.
  useEffect(() => {
    if (!isMotionValue(activity)) return;
    return activity.on("change", (value) => {
      if (latest.current.active && !latest.current.reducedMotion) target.set(level(value));
      renderer.current?.requestDraw();
    });
  }, [activity, target]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to the smoothed spring MotionValue to trigger WebGL canvas redraws while mounted.
  useEffect(() => smooth.on("change", () => renderer.current?.requestDraw()), [smooth]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Owns the imperative WebGL orb renderer lifecycle for the mounted canvas DOM node.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let sample: Uint8Array<ArrayBuffer> | null = null;
    let audioSource: AnalyserNode | null = null;
    const failed = (failure: Error) => {
      setError(failure);
      latest.current.onError?.(failure);
    };
    try {
      renderer.current = createOrbRenderer(
        element,
        () => {
          const current = latest.current;
          if (current.analyser && current.active && !current.reducedMotion) {
            if (audioSource !== current.analyser || sample?.length !== current.analyser.fftSize) {
              audioSource = current.analyser;
              sample = new Uint8Array(new ArrayBuffer(current.analyser.fftSize));
            }
            if (sample) {
              current.analyser.getByteTimeDomainData(sample);
              let sum = 0;
              for (const byte of sample) sum += ((byte - 128) / 128) ** 2;
              target.set(level(Math.sqrt(sum / sample.length) * 3));
            }
          }
          return {
            activity: current.active && !current.reducedMotion ? level(smooth.get()) : 0,
            colors: current.colors,
            speed: Number.isFinite(current.speed) ? Math.max(0, current.speed) : 1,
            animated:
              current.active && !current.reducedMotion && (current.speed > 0 || !!current.analyser),
          };
        },
        failed,
      );
    } catch (failure) {
      failed(failure instanceof Error ? failure : new Error(String(failure)));
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [smooth, target]);

  return (
    <div
      {...props}
      role="img"
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-slot="voice-orb"
      data-render-state={error ? "error" : "ready"}
      className={cn("relative aspect-square w-64 shrink-0", className)}
      style={style}
    >
      {error ? (
        <div
          className="flex size-full items-center justify-center rounded-full border border-border p-2 text-center text-xs text-muted-foreground"
          style={{
            background: `radial-gradient(circle at 35% 30%, ${colors[1]}55, ${colors[0]}33 55%, ${colors[2]}44)`,
          }}
        >
          <span className="sr-only">{t("unavailable")}</span>
        </div>
      ) : (
        <motion.div className="size-full" style={{ transform: reducedMotion ? "none" : transform }}>
          <canvas ref={canvas} className="block size-full" />
        </motion.div>
      )}
    </div>
  );
}
