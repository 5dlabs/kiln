import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ModelSelection,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AudioLinesIcon, ExternalLinkIcon } from "lucide-react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import {
  selectRealtimeVoiceThread,
  startVoiceConversation,
  stopVoiceConversation,
  useVoiceConversation,
  type EnsureRealtimeThreadResult,
} from "../../speech/voiceConversation";
import { useVoiceConversationGrant } from "../../speech/voiceConversationConsent";
import {
  realtimeChatVoiceBlocker,
  voiceConversationBlocker,
  voiceConversationStatus,
} from "../../speech/voiceConversationStatus";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { popOutSuperbot, useSuperbotSurface } from "../superbot/superbotSurfaceStore";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * Single full-duplex Talk action in the composer.
 * Starts the unified realtime conversation for the active thread (never silently substituting the
 * legacy voice router route), with no competing duplicate Voice/Realtime triggers.
 */
export function ComposerVoiceConversationButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly realtimeThreadBlockedReason?: string | undefined;
  readonly ensureRealtimeThread?: (() => Promise<EnsureRealtimeThreadResult>) | undefined;
}) {
  const {
    environmentId,
    threadId,
    modelSelection,
    realtimeThreadBlockedReason,
    ensureRealtimeThread,
  } = props;
  const navigate = useNavigate();
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.voiceConversation === true,
  );
  const realtimeSupported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.voiceRealtime === true,
  );
  const namedTalkSupported = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.voiceNamedTalk === true,
  );
  const elevenLabs = useEnvironmentSettings(environmentId, (settings) => settings.elevenLabs);
  const voiceThreadId = useEnvironmentSettings(
    environmentId,
    (settings) => settings.voiceRouterThreadId,
  );
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canTalk = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const grant = useVoiceConversationGrant();
  const microphoneId = useClientSettings().voiceMicrophone;
  const conversation = useVoiceConversation();
  const surfaceState = useSuperbotSurface();
  if (!supported) return null;

  const running = conversation?.phase === "connecting" || conversation?.phase === "live";
  // One conversation per window: while it runs elsewhere, this composer cannot start another.
  const elsewhere = running && conversation.environmentId !== environmentId;
  const blocker =
    threadId !== undefined
      ? realtimeChatVoiceBlocker({
          realtimeSupported,
          namedTalk: namedTalkSupported,
          connected: prepared !== null && canTalk,
          canRead,
          keySaved: elevenLabs.apiKey !== "",
          voiceId: elevenLabs.voiceId,
          zeroRetention: elevenLabs.zeroRetention,
          serverLocation: elevenLabs.serverLocation,
          consented: grant?.destination.environmentId === environmentId,
        })
      : voiceConversationBlocker({
          connected: prepared !== null && canTalk,
          keySaved: elevenLabs.apiKey !== "",
          voiceId: elevenLabs.voiceId,
          voiceThreadId,
          consented: grant?.destination.environmentId === environmentId,
        });

  const label = running
    ? "End voice conversation"
    : blocker === undefined
      ? "Talk"
      : "Set up voice conversation";
  const detail = running
    ? elsewhere
      ? "Running on another environment"
      : voiceConversationStatus(conversation).label
    : conversation?.environmentId === environmentId
      ? (conversation.error?.message ?? realtimeThreadBlockedReason ?? blocker)
      : (realtimeThreadBlockedReason ?? blocker);
  const activeTarget = !elsewhere && running ? conversation?.realtimeTarget : undefined;

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant={running ? "default" : "ghost"}
              aria-label={label}
              aria-pressed={running}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                if (running) return stopVoiceConversation();
                // Nothing is granted or saved from here: setup and consent stay in Settings.
                if (blocker !== undefined || prepared === null || !grant) {
                  return void navigate({
                    to: "/settings/voice",
                    hash: "voice-conversation-section",
                  });
                }
                void startVoiceConversation({
                  prepared,
                  environmentId,
                  grantId: grant.id,
                  microphoneId,
                  ...(threadId
                    ? {
                        realtimeThreadId: threadId,
                        ...(surfaceState.watchedThread?.environmentId === environmentId
                          ? { watchedThreadId: surfaceState.watchedThread.threadId }
                          : {}),
                        ...(modelSelection ? { realtimeModelSelection: modelSelection } : {}),
                        ...(realtimeThreadBlockedReason ? { realtimeThreadBlockedReason } : {}),
                        ...(ensureRealtimeThread ? { ensureRealtimeThread } : {}),
                      }
                    : {}),
                });
              }}
              className="relative shrink-0"
            >
              <AudioLinesIcon />
            </Button>
          }
        />
        <TooltipPopup side="top">
          {label}
          {detail ? ` · ${detail}` : ""}
        </TooltipPopup>
      </Tooltip>
      {activeTarget &&
      threadId &&
      !realtimeThreadBlockedReason &&
      activeTarget.threadId !== threadId ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            if (!ensureRealtimeThread) {
              selectRealtimeVoiceThread(threadId, modelSelection);
              return;
            }
            void ensureRealtimeThread().then((ensured) => {
              if (ensured.ok) selectRealtimeVoiceThread(ensured.threadId, modelSelection);
            });
          }}
        >
          Use this chat for voice
        </Button>
      ) : null}
      {running && !elsewhere && surfaceState.surface === "docked" ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Pop out Voice Assistant"
                onClick={popOutSuperbot}
                className="shrink-0"
              >
                <ExternalLinkIcon />
              </Button>
            }
          />
          <TooltipPopup side="top">Pop out Voice Assistant</TooltipPopup>
        </Tooltip>
      ) : null}
    </>
  );
}
