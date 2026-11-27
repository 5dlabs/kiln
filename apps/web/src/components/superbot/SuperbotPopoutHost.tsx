import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  interruptVoiceConversation,
  setVoiceConversationMicMuted,
  stopVoiceConversation,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import { VoiceAgentSession } from "./beui/components/premium/voice-agent/voice-agent-session";
import {
  dockBackSuperbot,
  mapSnapshotToVoiceAgentStatus,
  markSuperbotPopupBlocked,
  resolveSuperbotTransportBadge,
  useSuperbotActivityValue,
  useSuperbotSurface,
} from "./superbotSurfaceStore";

const POPOUT_WINDOW_NAME = "t3-superbot-voice";
const POPOUT_FEATURES = "popup=yes,width=440,height=640,resizable=yes,scrollbars=no";

let currentPortalTarget: HTMLElement | null = null;
const portalTargetListeners = new Set<() => void>();

function setSharedPortalTarget(target: HTMLElement | null): void {
  if (currentPortalTarget === target) return;
  currentPortalTarget = target;
  for (const listener of portalTargetListeners) listener();
}

function subscribePortalTarget(listener: () => void): () => void {
  portalTargetListeners.add(listener);
  return () => {
    portalTargetListeners.delete(listener);
  };
}

function getPortalTargetSnapshot(): HTMLElement | null {
  return currentPortalTarget;
}

function cloneDocumentStyles(sourceDoc: Document, targetDoc: Document): void {
  targetDoc.documentElement.className = sourceDoc.documentElement.className;
  targetDoc.documentElement.style.cssText = sourceDoc.documentElement.style.cssText;
  targetDoc.body.className = sourceDoc.body.className;
  targetDoc.body.style.margin = "0";
  targetDoc.body.style.height = "100vh";
  targetDoc.body.style.overflow = "hidden";

  for (const node of sourceDoc.querySelectorAll('style, link[rel="stylesheet"]')) {
    const clone = targetDoc.importNode(node, true);
    targetDoc.head.appendChild(clone);
  }
}

export interface SuperbotPopoutHostProps {
  /** Optional handler to send an alternate typed message to the active Superbot thread. */
  readonly onSendText?: ((text: string) => void | Promise<void>) | undefined;
  /** Optional handler to restart a voice session from the standalone window. */
  readonly onStart?: (() => void) | undefined;
}

/**
 * Same-realm standalone Voice Assistant (Orb Session) host.
 * Uses window.open + ReactDOM.createPortal so popping out and docking back keep the exact
 * same LiveKit session, single microphone publisher, single audio receiver, and
 * live transcript without reconnecting.
 */
export function SuperbotPopoutHost({ onSendText, onStart }: SuperbotPopoutHostProps) {
  const surfaceState = useSuperbotSurface();
  const snapshot = useVoiceConversation();
  const activity = useSuperbotActivityValue();
  const portalTarget = useSyncExternalStore(
    subscribePortalTarget,
    getPortalTargetSnapshot,
    () => null,
  );
  const popupRef = useRef<Window | null>(null);
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens, styles, and closes the external browser popup window while the popout surface is active.
  useEffect(() => {
    if (surfaceState.surface !== "popout") {
      setSharedPortalTarget(null);
      const existing = popupRef.current;
      popupRef.current = null;
      if (existing && !existing.closed) {
        existing.close();
      }
      return;
    }

    const popup =
      typeof window !== "undefined" && typeof window.open === "function"
        ? window.open("about:blank", POPOUT_WINDOW_NAME, POPOUT_FEATURES)
        : null;

    if (!popup || !popup.document) {
      // Popup blocked by browser policy: stay in standalone Orb Session overlay fallback
      // without disconnecting the live voice session.
      markSuperbotPopupBlocked(true);
      setSharedPortalTarget(null);
      queueMicrotask(() => primaryActionRef.current?.focus());
      return;
    }

    popupRef.current = popup;
    popup.document.title = "T3 Superbot: Voice Assistant";
    popup.document.head.replaceChildren();
    popup.document.body.replaceChildren();
    cloneDocumentStyles(document, popup.document);

    const mount = popup.document.createElement("div");
    mount.id = "t3-superbot-popout-root";
    mount.style.height = "100%";
    mount.style.width = "100%";
    popup.document.body.appendChild(mount);
    setSharedPortalTarget(mount);

    // Closing the standalone window docks back cleanly without stopping the live voice session.
    const handleUnload = () => {
      if (popupRef.current === popup) {
        popupRef.current = null;
      }
      setSharedPortalTarget(null);
      dockBackSuperbot({ focusDock: true });
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        dockBackSuperbot({ focusDock: true });
      }
    };

    popup.addEventListener("beforeunload", handleUnload);
    popup.addEventListener("pagehide", handleUnload);
    popup.addEventListener("keydown", handleKeyDown);
    popup.focus();
    queueMicrotask(() => primaryActionRef.current?.focus());

    return () => {
      popup.removeEventListener("beforeunload", handleUnload);
      popup.removeEventListener("pagehide", handleUnload);
      popup.removeEventListener("keydown", handleKeyDown);
      if (popupRef.current === popup) {
        popupRef.current = null;
      }
      setSharedPortalTarget(null);
      if (!popup.closed) {
        popup.close();
      }
    };
  }, [surfaceState.surface]);

  if (surfaceState.surface !== "popout") return null;

  const status = mapSnapshotToVoiceAgentStatus(snapshot);
  const transport = resolveSuperbotTransportBadge(snapshot);
  const subtitle = snapshot?.realtimeTarget?.title
    ? `Talking in ${snapshot.realtimeTarget.title}`
    : snapshot?.phase === "live"
      ? "Voice thread active"
      : "Standalone Voice Assistant";

  const transcriptItems = snapshot?.transcript?.map((entry) => ({
    id: entry.id,
    role: entry.role,
    text: entry.text,
    status: entry.final ? ("final" as const) : ("streaming" as const),
  }));

  const sessionElement = (
    <VoiceAgentSession
      title="Superbot"
      subtitle={subtitle}
      transport={transport}
      status={status}
      muted={snapshot?.micMuted ?? false}
      activity={activity}
      error={snapshot?.error?.message}
      transcriptItems={transcriptItems}
      transcript={snapshot?.speaking?.text}
      onStart={() => onStart?.()}
      onEnd={stopVoiceConversation}
      onMutedChange={setVoiceConversationMicMuted}
      onInterrupt={interruptVoiceConversation}
      onDockBack={() => dockBackSuperbot({ focusDock: true })}
      onSendText={onSendText}
      textInputDisabled={!onSendText}
      primaryActionRef={primaryActionRef}
      surface={portalTarget ? "minimal" : "card"}
      className={portalTarget ? "h-full rounded-none border-0 shadow-none" : "max-w-md"}
    />
  );

  if (portalTarget) {
    return createPortal(sessionElement, portalTarget);
  }

  // Graceful fallback when browser blocks window.open popups.
  return (
    <div
      role="dialog"
      aria-label="Superbot Voice Assistant"
      data-slot="superbot-popout-fallback"
      className="fixed right-4 bottom-4 z-50 w-[380px] max-w-[calc(100vw-2rem)]"
    >
      {sessionElement}
    </div>
  );
}
