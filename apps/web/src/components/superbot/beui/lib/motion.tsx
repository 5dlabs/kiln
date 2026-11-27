import {
  type CSSProperties,
  type ComponentPropsWithoutRef,
  type ForwardedRef,
  forwardRef,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const MOTION_VALUE_BRAND = Symbol.for("t3.beui.motionValue");

export interface MotionValue<T = number> {
  readonly [MOTION_VALUE_BRAND]: true;
  get(): T;
  set(value: T): void;
  jump(value: T): void;
  on(event: "change", listener: (value: T) => void): () => void;
}

export function createMotionValue<T>(initial: T): MotionValue<T> {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  const notify = () => {
    for (const listener of listeners) listener(current);
  };
  return {
    [MOTION_VALUE_BRAND]: true,
    get: () => current,
    set: (value: T) => {
      if (Object.is(current, value)) return;
      current = value;
      notify();
    },
    jump: (value: T) => {
      current = value;
      notify();
    },
    on: (_event: "change", listener: (value: T) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function isMotionValue<T = unknown>(value: unknown): value is MotionValue<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    MOTION_VALUE_BRAND in value &&
    (value as Record<symbol, unknown>)[MOTION_VALUE_BRAND] === true
  );
}

export function useMotionValue<T>(initial: T): MotionValue<T> {
  const [value] = useState(() => createMotionValue(initial));
  return value;
}

export function useSpring(
  source: MotionValue<number>,
  config?: { stiffness?: number; damping?: number; mass?: number },
): MotionValue<number> {
  const output = useMotionValue(source.get());
  const stiffness = config?.stiffness ?? 500;
  const damping = config?.damping ?? 40;
  const mass = config?.mass ?? 0.6;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Drives the requestAnimationFrame spring loop from external MotionValue updates while mounted.
  useEffect(() => {
    let velocity = 0;
    let frame = 0;
    let lastTime = 0;

    const step = (now: number) => {
      frame = 0;
      const dt = lastTime > 0 ? Math.min(0.032, (now - lastTime) / 1000) : 1 / 60;
      lastTime = now;
      const target = source.get();
      const current = output.get();
      const force = -stiffness * (current - target) - damping * velocity;
      velocity += (force / mass) * dt;
      const next = current + velocity * dt;
      if (Math.abs(target - next) < 0.001 && Math.abs(velocity) < 0.001) {
        velocity = 0;
        output.set(target);
        lastTime = 0;
        return;
      }
      output.set(next);
      if (typeof requestAnimationFrame === "function") {
        frame = requestAnimationFrame(step);
      }
    };

    const start = () => {
      if (typeof requestAnimationFrame !== "function") {
        output.set(source.get());
        return;
      }
      if (frame === 0) {
        lastTime = 0;
        frame = requestAnimationFrame(step);
      }
    };

    const unsubscribe = source.on("change", start);
    start();
    return () => {
      unsubscribe();
      if (frame !== 0 && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frame);
      }
    };
  }, [source, output, stiffness, damping, mass]);

  return output;
}

export function useTransform<I, O>(
  source: MotionValue<I>,
  transform: (value: I) => O,
): MotionValue<O> {
  const output = useMotionValue(transform(source.get()));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to external source MotionValue updates to drive the derived MotionValue while mounted.
  useEffect(() => {
    output.set(transform(source.get()));
    return source.on("change", (value) => {
      output.set(transform(value));
    });
  }, [source, output, transform]);

  return output;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotionSnapshot, () => false);
}

type MotionStyle = {
  [K in keyof CSSProperties]: CSSProperties[K] | MotionValue<string | number>;
} & {
  scale?: number | MotionValue<number> | undefined;
};

type MotionExtraProps = {
  initial?: unknown;
  animate?: Record<string, unknown> | undefined;
  exit?: unknown;
  transition?: unknown;
  style?: MotionStyle | undefined;
};

function applyMotionStyle(element: HTMLElement, style: MotionStyle | undefined) {
  if (!style) return () => {};
  const unsubscribes: Array<() => void> = [];
  const sync = () => {
    const scaleRaw = style.scale;
    const scaleValue = isMotionValue(scaleRaw) ? scaleRaw.get() : scaleRaw;
    for (const [key, raw] of Object.entries(style)) {
      if (key === "scale" || raw === undefined) continue;
      const val = isMotionValue(raw) ? raw.get() : raw;
      if (key === "transform" && scaleValue !== undefined) {
        element.style.transform = `${String(val)} scale(${String(scaleValue)})`;
      } else {
        (element.style as unknown as Record<string, unknown>)[key] = val;
      }
    }
    if (scaleValue !== undefined && style.transform === undefined) {
      element.style.transform = `scale(${String(scaleValue)})`;
    }
  };
  sync();
  for (const raw of Object.values(style)) {
    if (isMotionValue(raw)) {
      unsubscribes.push(raw.on("change", sync));
    }
  }
  return () => {
    for (const unsub of unsubscribes) unsub();
  };
}

function resolveStaticStyle(
  style: MotionStyle | undefined,
  animate: Record<string, unknown> | undefined,
): CSSProperties | undefined {
  if (!style && !animate) return undefined;
  const resolved: Record<string, unknown> = {};
  if (animate) {
    for (const [key, val] of Object.entries(animate)) {
      if (key === "opacity" || key === "width" || key === "height") {
        resolved[key] = val;
      }
    }
  }
  if (style) {
    const scaleRaw = style.scale;
    const scaleValue = isMotionValue(scaleRaw) ? scaleRaw.get() : scaleRaw;
    for (const [key, raw] of Object.entries(style)) {
      if (key === "scale" || raw === undefined) continue;
      resolved[key] = isMotionValue(raw) ? raw.get() : raw;
    }
    if (scaleValue !== undefined && resolved.transform === undefined) {
      resolved.transform = `scale(${String(scaleValue)})`;
    }
  }
  return resolved as CSSProperties;
}

function assignForwardedRef<T>(ref: ForwardedRef<T>, value: T): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

function makeMotionElement<T extends "div" | "span" | "button">(Tag: T) {
  type Props = Omit<ComponentPropsWithoutRef<T>, "style"> & MotionExtraProps;
  const Element = Tag as "div";
  return forwardRef<HTMLElement, Props>(function MotionElement(props, ref) {
    const { initial: _i, animate, exit: _e, transition: _t, style, ...rest } = props as Props;
    const localRef = useRef<HTMLElement | null>(null);
    const setNodeRef = (node: HTMLElement | null) => {
      localRef.current = node;
      assignForwardedRef(ref, node);
    };

    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps DOM inline styles synced with external MotionValue subscriptions while mounted.
    useEffect(() => {
      if (!localRef.current) return;
      return applyMotionStyle(localRef.current, style);
    }, [style]);

    return (
      <Element
        {...(rest as ComponentPropsWithoutRef<"div">)}
        style={resolveStaticStyle(style, animate)}
        ref={setNodeRef}
      />
    );
  });
}

export const motion = {
  div: makeMotionElement("div"),
  span: makeMotionElement("span"),
  button: makeMotionElement("button"),
};
