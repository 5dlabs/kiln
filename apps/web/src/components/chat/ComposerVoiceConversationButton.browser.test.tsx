import { INITIAL_VOICE_CONVERSATION_STATE } from "@t3tools/client-runtime/voice-conversation";
import { DEFAULT_SERVER_SETTINGS, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import {
  selectRealtimeVoiceThread,
  startVoiceConversation,
  stopVoiceConversation,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import {
  grantVoiceConversation,
  revokeVoiceConversation,
} from "../../speech/voiceConversationConsent";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { ComposerVoiceConversationButton } from "./ComposerVoiceConversationButton";

vi.mock(import("@effect/atom-react"), { spy: true });
vi.mock(import("../../hooks/useSettings"), { spy: true });
vi.mock(import("../../state/session"), { spy: true });
vi.mock(import("../../speech/voiceConversation"), { spy: true });

const environmentId = EnvironmentId.make("voice-env");
const ready = {
  ...DEFAULT_SERVER_SETTINGS,
  elevenLabs: { ...DEFAULT_SERVER_SETTINGS.elevenLabs, apiKey: "saved", voiceId: "VoiceFixture01" },
  voiceRouterThreadId: ThreadId.make("voice-router"),
};

function setup(options: {
  readonly settings?: typeof DEFAULT_SERVER_SETTINGS;
  readonly supported?: boolean;
  readonly consented?: boolean;
  readonly realtime?: boolean;
  readonly namedTalk?: boolean;
  readonly phase?: "connecting" | "live";
  readonly activeTarget?: ThreadId;
}) {
  revokeVoiceConversation();
  if (options.consented ?? true) grantVoiceConversation(environmentId);
  const settings = options.settings ?? ready;
  const config = {
    environment: {
      capabilities: {
        voiceConversation: options.supported ?? true,
        voiceRealtime: options.realtime ?? false,
        voiceNamedTalk: options.namedTalk ?? false,
      },
    },
  };
  vi.mocked(useAtomValue).mockImplementation(((
    _atom: unknown,
    select?: (value: unknown) => unknown,
  ) => (select ? select(config) : config)) as never);
  vi.mocked(useEnvironmentSettings).mockImplementation(((
    _id: unknown,
    select: (value: unknown) => unknown,
  ) => select(settings)) as never);
  vi.mocked(useClientSettings).mockReturnValue({ voiceMicrophone: "" } as never);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(usePreparedConnection).mockReturnValue(Option.some({ environmentId }) as never);
  vi.mocked(startVoiceConversation).mockResolvedValue(undefined);
  vi.mocked(stopVoiceConversation).mockReturnValue(undefined);
  vi.mocked(selectRealtimeVoiceThread).mockReturnValue(undefined);
  vi.mocked(useVoiceConversation).mockReturnValue(
    options.phase
      ? {
          ...INITIAL_VOICE_CONVERSATION_STATE,
          phase: options.phase,
          environmentId,
          acknowledged: false,
          ...(options.activeTarget
            ? {
                realtimeTarget: { threadId: options.activeTarget, title: "Primary" },
              }
            : {}),
        }
      : null,
  );
}

it("starts the conversation under this device's consent with a single Talk trigger, and shows nothing where unsupported", async () => {
  setup({});
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
  );
  const button = screen.getByRole("button", { name: "Talk" });
  await expect.element(button).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(button);
  const grant = JSON.parse(window.localStorage.getItem("t3code:voice-conversation-grant:v1")!);
  expect(startVoiceConversation).toHaveBeenCalledWith(
    expect.objectContaining({ environmentId, grantId: grant.id }),
  );

  setup({ supported: false });
  await screen.rerender(<ComposerVoiceConversationButton environmentId={environmentId} />);
  expect(screen.getByRole("button").query()).toBeNull();
});

it("is pressed while a conversation is on, and ends it", async () => {
  setup({ phase: "live" });
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
  );
  const button = screen.getByRole("button", { name: "End voice conversation" });
  await expect.element(button).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(button);
  expect(stopVoiceConversation).toHaveBeenCalledTimes(1);
  expect(startVoiceConversation).not.toHaveBeenCalled();
});

it.each([
  ["consent is missing", { consented: false }],
  ["no voice thread is chosen", { settings: { ...ready, voiceRouterThreadId: null } }],
])("opens setup instead of starting when %s", async (_name, options) => {
  setup(options);
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
    { router: "/threads/1" },
  );
  await userEvent.click(screen.getByRole("button", { name: "Set up voice conversation" }));
  expect(startVoiceConversation).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/voice",
      hash: "voice-conversation-section",
    }),
  );
  // Clicking never grants consent on the user's behalf.
  if ("consented" in options)
    expect(window.localStorage.getItem("t3code:voice-conversation-grant:v1")).toBeNull();
});

it("renders a single Talk button for active threads and binds it to the selected thread without a competing ElevenLabs trigger", async () => {
  setup({ realtime: true });
  const threadId = ThreadId.make("selected-work-thread");
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} threadId={threadId} />,
  );
  expect(
    screen.getByRole("button", { name: "Start ElevenLabs Realtime in this thread" }).query(),
  ).toBeNull();
  const button = screen.getByRole("button", { name: "Talk" });
  await userEvent.click(button);
  expect(startVoiceConversation).toHaveBeenLastCalledWith(
    expect.objectContaining({ realtimeThreadId: threadId }),
  );
});

it("allows named Talk on an active thread without ElevenLabs credentials or global/zero-retention settings", async () => {
  setup({
    realtime: true,
    namedTalk: true,
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      elevenLabs: {
        ...DEFAULT_SERVER_SETTINGS.elevenLabs,
        apiKey: "",
        voiceId: "",
        zeroRetention: true,
        serverLocation: "eu",
      },
      voiceRouterThreadId: null,
    },
  });
  const threadId = ThreadId.make("named-talk-thread");
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} threadId={threadId} />,
  );
  const button = screen.getByRole("button", { name: "Talk" });
  await userEvent.click(button);
  expect(startVoiceConversation).toHaveBeenLastCalledWith(
    expect.objectContaining({ realtimeThreadId: threadId }),
  );
});

it("switches the active Realtime target only when the user chooses the new chat", async () => {
  const primary = ThreadId.make("primary");
  const next = ThreadId.make("next");
  setup({ realtime: true, phase: "live", activeTarget: primary });
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} threadId={primary} />,
  );
  const select = screen.getByRole("button", { name: "Use this chat for voice" });
  expect(select.query()).toBeNull();
  await screen.rerender(
    <ComposerVoiceConversationButton environmentId={environmentId} threadId={next} />,
  );
  expect(selectRealtimeVoiceThread).not.toHaveBeenCalled();
  await userEvent.click(select);
  expect(selectRealtimeVoiceThread).toHaveBeenCalledWith(next, undefined);
});
