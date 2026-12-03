import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { cn } from "../../../lib/cn";
import { useServerConfigs, useThreadShells } from "../../../state/entities";
import { useEnvironmentScope, usePreparedConnection } from "../../../state/session";
import { LIVE_TALK_VERIFIED } from "../SuperbotRouteScreen";
import {
  resolveDedicatedSuperbotOwner,
  resolveSuperbotModelSelection,
} from "../superbotSession.logic";
import { liveKitTalkAvailable } from "./liveKitTalkRoom";
import {
  dismissMobileTalkError,
  getMobileTalkSnapshot,
  isMobileTalkActive,
  startMobileTalk,
  stopMobileTalk,
  useMobileTalk,
} from "./mobileTalkSession";
import {
  SUPERBOT_TALK_DEV_NOTE,
  superbotTalkBlock,
  superbotTalkPresentation,
} from "./superbotTalk.logic";
import { createSuperbotTalkPorts } from "./superbotTalkPorts";

export function ComposerTalkBanner(props: { readonly environmentId: EnvironmentId }) {
  const talk = useMobileTalk();
  const active = isMobileTalkActive(talk.state);
  const isError =
    talk.state.phase === "error" && talk.target?.environmentId === props.environmentId;

  if (!active && !isError) return null;

  if (isError) {
    return (
      <View className="min-w-0 flex-row items-center gap-2 px-4 py-3">
        <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-danger-foreground">
          {talk.state.error ?? "Voice conversation stopped."}
        </Text>
        <Pressable
          accessibilityLabel="Dismiss voice conversation error"
          accessibilityRole="button"
          className="size-7 items-center justify-center active:opacity-70"
          hitSlop={8}
          onPress={dismissMobileTalkError}
        >
          <SymbolView
            name="xmark"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
    );
  }

  const targetTitle = talk.targetTitle ?? "Superbot";
  const presentation = superbotTalkPresentation(talk.state, targetTitle);

  return (
    <View className="min-w-0 flex-row items-center gap-2 border-b border-border-subtle px-4 py-2">
      <View
        className={cn(
          "size-2 shrink-0 rounded-full",
          talk.state.phase === "speaking" ? "bg-primary" : "bg-danger",
        )}
      />
      <View className="min-w-0 flex-1">
        <Text
          accessibilityLiveRegion="polite"
          className="text-xs font-t3-medium text-foreground"
          numberOfLines={1}
        >
          {presentation.status} · {targetTitle}
        </Text>
        {__DEV__ && !LIVE_TALK_VERIFIED ? (
          <Text textRole="caption" className="text-foreground-muted">
            {SUPERBOT_TALK_DEV_NOTE}
          </Text>
        ) : null}
      </View>
      <Pressable
        accessibilityLabel={presentation.accessibilityLabel}
        accessibilityRole="button"
        className="rounded-full bg-danger px-2.5 py-1 active:opacity-70"
        hitSlop={6}
        onPress={stopMobileTalk}
      >
        <Text className="text-xs font-t3-semibold text-danger-foreground">Stop</Text>
      </Pressable>
    </View>
  );
}

export function ComposerTalkButton(props: {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: T3ServerConfig | null;
  readonly connected: boolean;
  readonly isDraft?: boolean;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
}) {
  const { scale } = useAndroidControlSizing();
  const talk = useMobileTalk();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope);
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const capabilities = props.serverConfig?.environment.capabilities;
  const threads = useThreadShells();
  const serverConfigs = useServerConfigs();
  const { environmentId } = props;
  const superbotThread = useMemo(() => {
    const config = serverConfigs.get(environmentId);
    if (!config) return null;
    return resolveDedicatedSuperbotOwner({
      threads: threads.filter((thread) => thread.environmentId === environmentId),
      serverConfigs: new Map([[environmentId, config]]),
    }).superbotThread;
  }, [environmentId, serverConfigs, threads]);
  const superbotModelSelection =
    superbotThread === null ? null : resolveSuperbotModelSelection({ superbotThread });
  const provider = props.serverConfig?.providers.find(
    (candidate) => candidate.instanceId === superbotModelSelection?.instanceId,
  );
  const active = isMobileTalkActive(talk.state);
  const isConnecting = talk.state.phase === "connecting" || talk.state.phase === "reconnecting";

  const block = superbotTalkBlock({
    connected: props.connected && prepared !== null,
    canOperate,
    canRead,
    serverRealtime: capabilities?.voiceRealtime === true,
    serverLiveKit: capabilities?.liveKitVoiceRuntime === true,
    modelAvailable: provider !== undefined && provider.enabled && provider.status !== "disabled",
    nativeLiveKit: liveKitTalkAvailable(),
    liveVerified: LIVE_TALK_VERIFIED,
    devLiveTalkOverride: __DEV__,
    hasDedicatedThread: superbotThread !== null,
  });
  const unavailable = !active && block !== null;
  const showAccessInfo = (!canOperate || !canRead) && (__DEV__ || LIVE_TALK_VERIFIED);
  if (unavailable && props.isDraft && !showAccessInfo) return null;

  const presentation = superbotTalkPresentation(
    talk.state,
    (active ? talk.targetTitle : superbotThread?.title) || "Superbot",
  );
  const large = props.size === "large";
  const circleSize = Math.round((large ? 44 : 30) * scale);
  const iconSize = Math.round((active ? (large ? 18 : 14) : large ? 24 : 20) * scale);
  const disabled = !active && props.disabled === true;

  const handlePress = () => {
    if (isMobileTalkActive(getMobileTalkSnapshot().state)) {
      stopMobileTalk();
      return;
    }
    if (
      block !== null ||
      prepared === null ||
      superbotThread === null ||
      superbotModelSelection === null
    ) {
      Dialog.alert(
        "Talk unavailable",
        block ?? "The dedicated Superbot conversation is unavailable.",
      );
      return;
    }
    startMobileTalk({
      target: {
        environmentId: superbotThread.environmentId,
        threadId: superbotThread.id,
        modelSelection: superbotModelSelection,
      },
      targetTitle: superbotThread.title || "Superbot",
      ports: createSuperbotTalkPorts(superbotThread.environmentId, superbotThread.id, prepared),
    });
  };

  return (
    <Pressable
      accessibilityLabel={unavailable ? "Why Talk is unavailable" : presentation.accessibilityLabel}
      accessibilityRole="button"
      accessibilityHint={
        active
          ? undefined
          : (block ?? (__DEV__ && !LIVE_TALK_VERIFIED ? SUPERBOT_TALK_DEV_NOTE : undefined))
      }
      accessibilityState={{ busy: isConnecting, disabled, selected: active }}
      className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
      disabled={disabled}
      onPress={handlePress}
      style={{ opacity: disabled || unavailable ? 0.45 : 1 }}
    >
      <View
        className={cn(
          "items-center justify-center",
          active ? "rounded-full bg-danger" : "size-[44px]",
        )}
        style={active ? { width: circleSize, height: circleSize } : undefined}
      >
        {isConnecting ? (
          <AppActivityIndicator size="small" colorClassName="accent-danger-foreground" />
        ) : (
          <SymbolView
            name={active ? "stop.fill" : unavailable ? "info.circle" : "waveform"}
            size={iconSize}
            weight={active ? "semibold" : "regular"}
            tintColorClassName={active ? "accent-danger-foreground" : "accent-icon"}
            type="monochrome"
          />
        )}
      </View>
    </Pressable>
  );
}
