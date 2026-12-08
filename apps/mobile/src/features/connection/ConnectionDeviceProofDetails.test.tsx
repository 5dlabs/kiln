import {
  BearerConnectionTarget,
  RelayConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { NamedTalkProofKeyUnavailableError } from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationReadScope, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { runSpeech } from "../voice-input/voiceDestination";
import { ConnectionDeviceProofDetails } from "./ConnectionDeviceProofDetails";

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: vi.fn(),
  usePreparedConnection: vi.fn(),
}));
vi.mock("../voice-input/voiceDestination", () => ({ runSpeech: vi.fn() }));

const environmentId = EnvironmentId.make("paired-test");
const otherEnvironmentId = EnvironmentId.make("different-environment");
const label = "Test Mini";
const paired: PreparedConnection = {
  environmentId,
  label,
  target: new BearerConnectionTarget({ environmentId, label, connectionId: "paired-route" }),
  httpBaseUrl: "https://mini.example.test/private?token=do-not-display",
  socketUrl: "wss://mini.example.test/ws",
  httpAuthorization: { _tag: "Bearer", token: "do-not-display" },
};

async function mount(prepared: PreparedConnection, operate = true) {
  vi.mocked(usePreparedConnection).mockImplementation((id) =>
    id === environmentId ? Option.some(prepared) : Option.none(),
  );
  vi.mocked(useEnvironmentScope).mockImplementation(
    (id, scope) => id === environmentId && (operate || scope === AuthOrchestrationReadScope),
  );
  vi.mocked(runSpeech).mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = () =>
    act(async () => root.render(<ConnectionDeviceProofDetails environmentId={environmentId} />));
  await render();
  return {
    container,
    render,
    async press() {
      await act(async () => container.querySelector("button")?.click());
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("enrolls automatically and shows short verification code without ever displaying raw tokens or thumbprints", async () => {
  vi.mocked(runSpeech)
    .mockResolvedValueOnce({
      status: "pending_owner_approval",
      enrollmentId: "enroll-1",
      verificationCode: "ABCD-EFGH",
      host: "mini.example.test",
      expiresAt: DateTime.makeUnsafe("2026-12-01T00:10:00.000Z"),
      isKeyRotation: false,
    })
    .mockResolvedValueOnce({
      status: "enrolled",
      host: "mini.example.test",
      expiresAt: DateTime.makeUnsafe("2026-12-30T00:00:00.000Z"),
    });

  using view = await mount(paired);
  expect(view.container.textContent).toContain(
    "https://mini.example.test · Environment paired-test",
  );
  expect(view.container.textContent).not.toContain("do-not-display");
  expect(view.container.textContent).not.toContain("Copy thumbprint");

  await view.press();
  expect(view.container.textContent).toContain("ABCD-EFGH");
  expect(view.container.textContent).toContain("Confirm this code on your Mac");

  await view.press();
  expect(view.container.textContent).toContain("Named Talk is active for this device");
  expect(view.container.textContent).toContain("mini.example.test");

  // Switching route resets enrollment UI state cleanly.
  vi.mocked(usePreparedConnection).mockReturnValue(
    Option.some({ ...paired, httpBaseUrl: "https://other.example.test" }),
  );
  await view.render();
  expect(view.container.textContent).toContain("https://other.example.test");
  expect(view.container.textContent).not.toContain("Named Talk is active");
});

it.each([
  { reason: "read-only", prepared: paired, operate: false },
  { reason: "cleartext", prepared: { ...paired, httpBaseUrl: "http://mini.example.test" } },
  { reason: "loopback", prepared: { ...paired, httpBaseUrl: "https://127.0.0.1" } },
  { reason: "another environment", prepared: { ...paired, environmentId: otherEnvironmentId } },
  {
    reason: "managed relay",
    prepared: { ...paired, target: new RelayConnectionTarget({ environmentId, label }) },
  },
])("hides the item for $reason", async ({ prepared, operate }) => {
  vi.mocked(runSpeech).mockClear();
  using view = await mount(prepared, operate);
  expect(view.container.textContent).toBe("");
  expect(runSpeech).not.toHaveBeenCalled();
});

it("surfaces the secure fallback for missing hardware proof keys and redacts unexpected errors", async () => {
  vi.mocked(runSpeech)
    .mockRejectedValueOnce(
      new NamedTalkProofKeyUnavailableError({
        message: "Use the native Lens-Rig app build with Secure Store enabled.",
      }),
    )
    .mockRejectedValueOnce(new Error("private internal error details"));

  using view = await mount(paired);
  await view.press();
  expect(view.container.textContent).toContain(
    "Use the native Lens-Rig app build with Secure Store enabled.",
  );

  await view.press();
  expect(view.container.textContent).toContain("Could not enroll this device for Named Talk.");
  expect(view.container.textContent).not.toContain("private internal error details");
});
