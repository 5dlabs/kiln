import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
  }) => <div aria-label={accessibilityLabel}>{children}</div>,
  Pressable: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button type="button" aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));

vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({
    label,
    selected,
    onPress,
  }: {
    label: string;
    selected: boolean;
    onPress: () => void;
  }) => (
    <button type="button" role="radio" aria-checked={selected} onClick={onPress}>
      {label}
    </button>
  ),
}));

import {
  ProviderDriverKind,
  ProviderInstanceId,
  TrimmedNonEmptyString,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";

import { SuperbotModelSelector } from "./SuperbotModelSelector";

const PROVIDERS: ReadonlyArray<ServerProvider> = [
  {
    instanceId: ProviderInstanceId.make("codex-main"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-27T12:00:00.000Z",
    models: [
      {
        slug: TrimmedNonEmptyString.make("gpt-5.4"),
        name: TrimmedNonEmptyString.make("GPT-5.4"),
        isDefault: true,
        isCustom: false,
        capabilities: null,
      },
    ],
    slashCommands: [],
    skills: [],
  } as unknown as ServerProvider,
  {
    instanceId: ProviderInstanceId.make("claude-main"),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: TrimmedNonEmptyString.make("Claude"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-27T12:00:00.000Z",
    models: [
      {
        slug: TrimmedNonEmptyString.make("claude-opus-4-6"),
        name: TrimmedNonEmptyString.make("Claude Opus 4.6"),
        shortName: TrimmedNonEmptyString.make("Opus 4.6"),
        isDefault: true,
        isCustom: false,
        capabilities: null,
      },
    ],
    slashCommands: [],
    skills: [],
  } as unknown as ServerProvider,
];

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (host) {
    host.remove();
    host = null;
  }
});

describe("SuperbotModelSelector", () => {
  it("opens available T3 harness/model options and reports the selected ModelSelection", () => {
    const initial: ModelSelection = {
      instanceId: ProviderInstanceId.make("codex-main"),
      model: TrimmedNonEmptyString.make("gpt-5.4"),
    };
    const onSelect = vi.fn();

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(
        <SuperbotModelSelector selection={initial} providers={PROVIDERS} onSelect={onSelect} />,
      );
    });

    const toggle = host.querySelector(
      'button[aria-label="Lens-Rig model: Codex · GPT-5.4"]',
    ) as HTMLButtonElement | null;
    expect(toggle).not.toBeNull();
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(0);

    act(() => toggle!.click());
    const options = [...host.querySelectorAll('[role="radio"]')];
    expect(options.map((el) => el.textContent)).toEqual(["Claude · Opus 4.6", "Codex · GPT-5.4"]);

    act(() => (options[0] as HTMLButtonElement).click());
    expect(onSelect).toHaveBeenCalledWith({
      instanceId: ProviderInstanceId.make("claude-main"),
      model: TrimmedNonEmptyString.make("claude-opus-4-6"),
    });
    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(0);
  });
});
