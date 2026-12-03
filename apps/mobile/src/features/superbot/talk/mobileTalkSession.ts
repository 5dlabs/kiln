import type { ModelSelection } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { SUPERBOT_TALK_STOPPED, type SuperbotTalkState } from "./superbotTalk.logic";
import {
  startSuperbotTalk,
  type SuperbotTalkPorts,
  type SuperbotTalkSession,
  type SuperbotTalkTarget,
} from "./superbotTalkConversation";

interface MobileTalkSnapshot {
  readonly state: SuperbotTalkState;
  readonly target: SuperbotTalkTarget | null;
  readonly targetTitle: string | null;
}

const STOPPED: MobileTalkSnapshot = {
  state: SUPERBOT_TALK_STOPPED,
  target: null,
  targetTitle: null,
};

let snapshot = STOPPED;
let current: { session: SuperbotTalkSession | null } | null = null;
const listeners = new Set<() => void>();
const beforeStartHooks = new Set<() => void | Promise<void>>();

function publish(next: MobileTalkSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function isMobileTalkActive(state: SuperbotTalkState): boolean {
  return state.phase !== "stopped" && state.phase !== "error";
}

export function registerMobileTalkBeforeStart(hook: () => void | Promise<void>): () => void {
  beforeStartHooks.add(hook);
  return () => beforeStartHooks.delete(hook);
}

export function stopMobileTalk(): void {
  const previous = current;
  current = null;
  previous?.session?.stop();
  if (snapshot !== STOPPED) publish(STOPPED);
}

export function dismissMobileTalkError(): void {
  if (snapshot.state.phase === "error") publish(STOPPED);
}

export function startMobileTalk(input: {
  readonly target: SuperbotTalkTarget;
  readonly targetTitle: string;
  readonly ports: SuperbotTalkPorts;
}): () => void {
  stopMobileTalk();
  const owner: NonNullable<typeof current> = { session: null };
  current = owner;
  const { ports, target, targetTitle } = input;
  const session = startSuperbotTalk({
    target,
    ports: {
      ...ports,
      requestMicrophone: async () => {
        if (current !== owner) return false;
        await Promise.all([...beforeStartHooks].map((hook) => hook()));
        return current === owner && (await ports.requestMicrophone());
      },
    },
    onState(state) {
      if (current !== owner) return;
      if (!isMobileTalkActive(state)) current = null;
      if (state.phase === "stopped") publish(STOPPED);
      else publish({ state, target, targetTitle });
    },
  });
  owner.session = session;
  if (current !== owner) session.stop();
  return () => {
    if (current === owner) stopMobileTalk();
  };
}

export function setMobileTalkModelSelection(
  target: Pick<SuperbotTalkTarget, "environmentId" | "threadId">,
  selection: ModelSelection,
): void {
  if (
    current?.session &&
    snapshot.target?.environmentId === target.environmentId &&
    snapshot.target.threadId === target.threadId
  ) {
    current.session.setModelSelection(selection);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getMobileTalkSnapshot(): MobileTalkSnapshot {
  return snapshot;
}

export function useMobileTalk(): MobileTalkSnapshot {
  return useSyncExternalStore(subscribe, getMobileTalkSnapshot, getMobileTalkSnapshot);
}
