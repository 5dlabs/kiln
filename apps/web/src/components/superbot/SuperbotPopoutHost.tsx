import {
  buildSuperbotMessageWithWatchedContext,
  resolveSuperbotThreads,
  summarizeWatchedThreadProgress,
} from "@t3tools/client-runtime/voice-conversation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { newMessageId } from "../../lib/utils";
import {
  interruptVoiceConversation,
  setRealtimeVoiceWatchedThread,
  setVoiceConversationMicMuted,
  stopVoiceConversation,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import { useQuietThreadShells, useServerConfigs } from "../../state/entities";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { VoiceAgentSession } from "./beui/components/premium/voice-agent/voice-agent-session";
import { SuperbotWatchedThreadPane } from "./SuperbotWatchedThreadPane";
import {
  dockBackSuperbot,
  mapSnapshotToVoiceAgentStatus,
  markSuperbotPopupBlocked,
  resolveSuperbotTransportBadge,
  setSuperbotWatchedThread,
  useSuperbotActivityValue,
  useSuperbotSurface,
  useSuperbotWatchedThread,
} from "./superbotSurfaceStore";

const POPOUT_WINDOW_NAME = "t3-superbot-voice";
const POPOUT_FEATURES = "popup=yes,width=440,height=720,resizable=yes,scrollbars=no";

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

function SuperbotPopoutSession({
  onSendText,
  onStart,
  portalTarget,
  primaryActionRef,
}: SuperbotPopoutHostProps & {
  readonly portalTarget: HTMLElement | null;
  readonly primaryActionRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const snapshot = useVoiceConversation();
  const activity = useSuperbotActivityValue();
  const threads = useQuietThreadShells();
  const serverConfigs = useServerConfigs();
  const watchedRef = useSuperbotWatchedThread();
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [sendError, setSendError] = useState<string | null>(null);

  const voiceRouterThreadIdsByEnv = useMemo(() => {
    const map = new Map<EnvironmentId, ThreadId | null>();
    for (const [envId, config] of serverConfigs) {
      map.set(envId, config.settings.voiceRouterThreadId ?? null);
    }
    return map;
  }, [serverConfigs]);

  const activeSuperbotRef = useMemo<ScopedThreadRef | null>(() => {
    if (!snapshot?.environmentId || !snapshot.realtimeTarget?.threadId) return null;
    return {
      environmentId: snapshot.environmentId,
      threadId: snapshot.realtimeTarget.threadId,
    };
  }, [snapshot?.environmentId, snapshot?.realtimeTarget?.threadId]);

  const { superbotThread, isDedicatedSuperThread, watchableThreads } = useMemo(
    () =>
      resolveSuperbotThreads({
        threads,
        voiceRouterThreadIdsByEnv,
        activeSuperbotRef,
      }),
    [threads, voiceRouterThreadIdsByEnv, activeSuperbotRef],
  );

  const watchedThread = useMemo(
    () =>
      watchedRef
        ? (watchableThreads.find(
            (thread) =>
              thread.environmentId === watchedRef.environmentId &&
              thread.id === watchedRef.threadId,
          ) ?? null)
        : null,
    [watchableThreads, watchedRef],
  );

  const watchedDetailState = useEnvironmentThread(
    watchedThread?.environmentId ?? null,
    watchedThread?.id ?? null,
  );
  const watchedProjection = Option.getOrNull(watchedDetailState.data);

  const watchedProgress = useMemo(() => {
    if (!watchedThread) return null;
    const livePendingCount =
      watchedProjection?.runtimeRequests.filter((req) => req.status === "pending").length ?? 0;
    const shellNeedsInput = watchedThread.hasPendingApprovals || watchedThread.hasPendingUserInput;
    return summarizeWatchedThreadProgress({
      thread: watchedThread,
      runs: watchedProjection?.runs ?? null,
      messages: watchedProjection?.messages ?? null,
      pendingRequestCount: Math.max(livePendingCount, shellNeedsInput ? 1 : 0),
      nowMs: Date.now(),
    });
  }, [watchedThread, watchedProjection]);

  const watchedVoiceThreadId =
    watchedThread && (!snapshot?.environmentId || watchedThread.environmentId === snapshot.environmentId)
      ? watchedThread.id
      : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Propagates Option B watched-thread context to the active realtime voice WebSocket without reconnecting.
  useEffect(() => {
    if (!snapshot || (snapshot.phase !== "connecting" && snapshot.phase !== "live")) return;
    setRealtimeVoiceWatchedThread(watchedVoiceThreadId);
  }, [snapshot?.phase, snapshot?.environmentId, watchedVoiceThreadId]);

  const dispatchTarget = superbotThread ?? watchedThread;

  const effectiveOnSendText = useMemo(() => {
    if (onSendText) return onSendText;
    if (!dispatchTarget) return undefined;
    return async (rawText: string) => {
      setSendError(null);
      const { text, context } = buildSuperbotMessageWithWatchedContext({
        text: rawText,
        targetRef: {
          environmentId: dispatchTarget.environmentId,
          threadId: dispatchTarget.id,
        },
        watched: watchedThread
          ? {
              environmentId: watchedThread.environmentId,
              threadId: watchedThread.id,
              title: watchedThread.title,
            }
          : null,
      });
      const result = await startThreadTurn({
        environmentId: dispatchTarget.environmentId,
        input: {
          threadId: dispatchTarget.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            text,
            attachments: [],
            ...(context ? { context } : {}),
          },
          runtimeMode: dispatchTarget.runtimeMode,
          interactionMode: dispatchTarget.interactionMode,
          dispatchMode: "auto",
          creationSource: "web",
          createdAt: new Date().toISOString(),
        },
      });
      if (result._tag === "Failure") {
        const failure = squashAtomCommandFailure(result);
        setSendError(
          failure instanceof Error && failure.message.trim().length > 0
            ? failure.message
            : "Could not send message to Superbot.",
        );
      }
    };
  }, [dispatchTarget, onSendText, startThreadTurn, watchedThread]);

  const status = mapSnapshotToVoiceAgentStatus(snapshot);
  const transport = resolveSuperbotTransportBadge(snapshot);
  const subtitle =
    isDedicatedSuperThread && superbotThread
      ? `Superbot · ${superbotThread.title}`
      : snapshot?.realtimeTarget?.title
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

  const textInputPlaceholder =
    watchedThread &&
    dispatchTarget &&
    (watchedThread.environmentId !== dispatchTarget.environmentId ||
      watchedThread.id !== dispatchTarget.id)
      ? `Ask Superbot about ${watchedThread.title.trim() || "this thread"}…`
      : "Type a message to Superbot…";

  const progressSlot = (
    <div className="space-y-1.5">
      <SuperbotWatchedThreadPane
        watchableThreads={watchableThreads}
        watchedThread={watchedThread}
        progress={watchedProgress}
        onSelectThread={setSuperbotWatchedThread}
      />
      {sendError ? (
        <p role="alert" className="px-1 text-2xs text-destructive">
          {sendError}
        </p>
      ) : null}
    </div>
  );

  const sessionElement = (
    <VoiceAgentSession
      title="Superbot"
      subtitle={subtitle}
      transport={transport}
      status={status}
      muted={snapshot?.micMuted ?? false}
      activity={activity}
      error={snapshot?.error?.message}
      progressSlot={progressSlot}
      transcriptItems={transcriptItems}
      transcript={snapshot?.speaking?.text}
      onStart={() => onStart?.()}
      onEnd={stopVoiceConversation}
      onMutedChange={setVoiceConversationMicMuted}
      onInterrupt={interruptVoiceConversation}
      onDockBack={() => dockBackSuperbot({ focusDock: true })}
      onSendText={effectiveOnSendText}
      textInputPlaceholder={textInputPlaceholder}
      textInputDisabled={!effectiveOnSendText}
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
      className="fixed right-4 bottom-4 z-50 w-[396px] max-w-[calc(100vw-2rem)]"
    >
      {sessionElement}
    </div>
  );
}

/**
 * Same-realm standalone Voice Assistant (Orb Session) host.
 * Uses window.open + ReactDOM.createPortal so popping out and docking back keep the exact
 * same LiveKit session, single microphone publisher, single audio receiver, and
 * live transcript without reconnecting.
 */
export function SuperbotPopoutHost({ onSendText, onStart }: SuperbotPopoutHostProps) {
  const surfaceState = useSuperbotSurface();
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

  return (
    <SuperbotPopoutSession
      onSendText={onSendText}
      onStart={onStart}
      portalTarget={portalTarget}
      primaryActionRef={primaryActionRef}
    />
  );
}
