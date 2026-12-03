import { useEffect, useRef } from "react";
import { observeResize } from "~/lib/observeResize";

const BOTTOM_STICKY_THRESHOLD_PX = 36;

export const HIDDEN_SCROLLBAR_CLASS =
  "[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden";

/**
 * Keeps a scrollable pane pinned to the latest content on open, scope/thread switch,
 * sibling resize, and new arrivals without fighting manual scroll-up.
 */
export function useFollowLatestScroll(input: {
  readonly scopeKey: string;
  readonly contentSignature: string;
}) {
  const { scopeKey, contentSignature } = input;
  const ref = useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = useRef(true);
  const lastScopeKeyRef = useRef<string | null>(null);
  const lastContentSignatureRef = useRef<string | null>(null);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distanceFromBottom <= BOTTOM_STICKY_THRESHOLD_PX;
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes DOM scroll position to the latest item on mount, scope change, and incoming messages.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scopeChanged = lastScopeKeyRef.current !== scopeKey;
    const contentChanged = lastContentSignatureRef.current !== contentSignature;
    lastScopeKeyRef.current = scopeKey;
    lastContentSignatureRef.current = contentSignature;
    if (scopeChanged) {
      pinnedToBottomRef.current = true;
    }
    if (!pinnedToBottomRef.current || (!scopeChanged && !contentChanged)) return;
    el.scrollTop = el.scrollHeight;
    const win = el.ownerDocument?.defaultView ?? window;
    const frameId = win.requestAnimationFrame(() => {
      if (pinnedToBottomRef.current && ref.current === el) {
        el.scrollTop = el.scrollHeight;
      }
    });
    return () => {
      win.cancelAnimationFrame(frameId);
    };
  }, [scopeKey, contentSignature]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keeps the scroll container pinned to the latest item when sibling sections (like collapsible Thread updates) resize its viewport.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observeResize(el, () => {
      if (pinnedToBottomRef.current && ref.current === el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, []);

  return { ref, onScroll };
}
