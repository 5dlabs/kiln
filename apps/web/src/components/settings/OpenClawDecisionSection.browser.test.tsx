import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { OpenClawDecisionSection } from "./OpenClawDecisionSection";

const state = vi.hoisted(() => ({ read: vi.fn(), allowed: true }));
vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      readOpenClawDecision: { permissionAtom: () => (state.allowed ? allowed : denied) },
    },
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.read }));

function setup() {
  state.allowed = true;
  state.read.mockReset();
}

it("reads only on request and clears stale results when the profile changes", async () => {
  setup();
  state.read.mockResolvedValue({
    _tag: "Success",
    value: {
      decisionModel: "liquid-ai/d1-ultra",
      decisionModels: [
        {
          provider: "liquid-ai",
          id: "d1-ultra",
          name: "Liquid AI d1 Ultra",
          pluginId: "liquid-ai",
        },
      ],
    },
  });
  // This section has no navigation dependency.
  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );
  expect(state.read).not.toHaveBeenCalled();
  const button = screen.getByRole("button", { name: "Read catalog" });
  await expect.element(button).toBeDisabled();
  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "t3-subscription");
  await userEvent.click(button);
  await expect.element(screen.getByText("Liquid AI d1 Ultra", { exact: true })).toBeVisible();
  expect(state.read).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: { profile: "t3-subscription" },
  });
  await expect.element(screen.getByRole("button", { name: /Evaluate/i })).not.toBeInTheDocument();
  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "another-profile");
  await expect
    .element(screen.getByText("Liquid AI d1 Ultra", { exact: true }))
    .not.toBeInTheDocument();
});

it("requires provider management permission before reading a profile", async () => {
  setup();
  state.allowed = false;
  // This section has no navigation dependency.
  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );
  await expect.element(screen.getByLabelText("Decision gateway profile")).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Read catalog" })).toBeDisabled();
  expect(state.read).not.toHaveBeenCalled();
});

it.each(["empty", "failure", "rejection"])("shows a safe %s state", async (mode) => {
  setup();
  if (mode === "rejection") state.read.mockRejectedValue(new Error("synthetic-sensitive-marker"));
  else
    state.read.mockResolvedValue(
      mode === "empty"
        ? { _tag: "Success", value: { decisionModel: null, decisionModels: [] } }
        : { _tag: "Failure", error: "synthetic-sensitive-marker" },
    );
  // This section has no navigation dependency.
  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );
  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "test-profile");
  await userEvent.click(screen.getByRole("button", { name: "Read catalog" }));
  if (mode === "empty")
    await expect.element(screen.getByText("No Decision models published")).toBeVisible();
  else
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Could not read the Decision catalog.");
  await expect.element(screen.getByText("synthetic-sensitive-marker")).not.toBeInTheDocument();
});
