import { RegistryContext } from "@effect/atom-react";
import {
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderInstanceEnvironmentVariableName,
  type ProviderAuthState,
  type ProviderInstallState,
  type ServerProvider,
  type UnifiedSettings,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import { AsyncResult, type Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  providers: null as unknown as Atom.Writable<ReadonlyArray<ServerProvider>>,
  providerAuthQuery: null as unknown,
  providerInstallQuery: null as unknown,
  providerAuth: null as ProviderAuthState | null,
  providerInstall: null as ProviderInstallState | null,
  settings: null as unknown as UnifiedSettings,
  canManageProviders: true,
  canWriteSettings: true,
  searchTargetId: null as string | null,
  readEnvironmentIds: [] as string[],
  updateEnvironmentIds: [] as string[],
  mutationEnvironmentIds: [] as string[],
  refresh: vi.fn(),
  updateProvider: vi.fn(),
  uninstall: vi.fn(),
  acceptUrlAuth: vi.fn(),
  startAuth: vi.fn(),
  updateSettings: vi.fn(),
  updateModelPreferences: vi.fn(),
  toggleFavorite: vi.fn(),
  mutateProviderInstance: vi.fn(),
  confirm: vi.fn<() => Promise<boolean>>(),
  showContextMenu: vi.fn<() => Promise<string | null>>(),
  openExternal: vi.fn<() => Promise<void>>(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const providers = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(Atom.keepAlive);
  state.providers = providers;
  const config = Atom.make(null);
  const providerAuth = Atom.make(null);
  const providerInstall = Atom.make(null);
  state.providerAuthQuery = providerAuth;
  state.providerInstallQuery = providerInstall;
  const commandLabels = {
    refreshProviders: "refresh",
    updateProvider: "update",
    uninstallAcpRegistryManagedBinary: "uninstall",
    acceptAcpRegistryUrlAuth: "accept-url-auth",
    startProviderAuth: "start-auth",
  } as const;
  const labelled = Object.fromEntries(
    Object.entries(commandLabels).map(([key, label]) => [
      key,
      { ...actual.serverEnvironment[key as keyof typeof commandLabels], label },
    ]),
  );
  return {
    ...actual,
    providersIgnoringCheckedAtAtom: (() => providers) as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      ...labelled,
      configValueAtom: (() => config) as never,
      providerAuthState: (() => providerAuth) as never,
      providerInstallState: (() => providerInstall) as never,
      providersValueAtom: (() => providers) as never,
    } as never,
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { label?: string }) =>
    ({
      refresh: state.refresh,
      update: state.updateProvider,
      uninstall: state.uninstall,
      "accept-url-auth": state.acceptUrlAuth,
      "start-auth": state.startAuth,
    })[command.label ?? ""] ?? vi.fn()) as never,
}));
vi.mock(import("~/localApi"), async (original) => {
  const api = {
    dialogs: { confirm: state.confirm },
    contextMenu: { show: state.showContextMenu },
    shell: { openExternal: state.openExternal },
  };
  return {
    ...(await original()),
    readLocalApi: (() => api) as never,
    ensureLocalApi: (() => api) as never,
  };
});
const queryListeners = vi.hoisted(() => new Set<() => void>());
vi.mock(import("../../state/query"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    queryListeners.add(listener);
    return () => queryListeners.delete(listener);
  };
  return {
    ...(await original()),
    useEnvironmentQuery: ((query: unknown) => ({
      data: useSyncExternalStore(subscribe, () =>
        query === state.providerAuthQuery
          ? state.providerAuth
          : query === state.providerInstallQuery
            ? state.providerInstall
            : null,
      ),
      error: null,
      isPending: false,
      refresh: vi.fn(),
    })) as never,
  };
});
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: ((environmentId: string) => {
    state.readEnvironmentIds.push(environmentId);
    return state.settings;
  }) as never,
  useUpdateEnvironmentSettings: ((environmentId: string) => {
    state.updateEnvironmentIds.push(environmentId);
    return state.updateSettings;
  }) as never,
  useUpdateEnvironmentModelPreferences: (() => state.updateModelPreferences) as never,
  useToggleEnvironmentModelFavorite: (() => state.toggleFavorite) as never,
  usePersistEnvironmentProviderInstanceMutation: ((environmentId: string) => {
    state.mutationEnvironmentIds.push(environmentId);
    return state.mutateProviderInstance;
  }) as never,
}));
vi.mock(import("../../state/session"), async (original) => {
  const scope = (environmentId: string, requested: string) =>
    environmentId === "remote-device" &&
    (requested === "providers:manage"
      ? state.canManageProviders
      : requested === "settings:write"
        ? state.canWriteSettings
        : requested === "orchestration:read");
  return {
    ...(await original()),
    useEnvironmentScope: scope as never,
    readEnvironmentScope: scope as never,
  };
});
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: (() => []) as never,
}));
vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  useSettingsSearchTargetId: () => state.searchTargetId,
  SettingsRow: (({
    id,
    title,
    description,
    status,
    control,
    children,
  }: {
    id?: string;
    title: ReactNode;
    description?: ReactNode;
    status?: ReactNode;
    control?: ReactNode;
    children?: ReactNode;
  }) => (
    <div id={id}>
      <h4>{title}</h4>
      {description}
      {status}
      {control}
      {children}
    </div>
  )) as never,
}));
vi.mock(import("./UsageProviderSettings"), async (original) => ({
  ...(await original()),
  UsageProviderSettings: (() => null) as never,
}));
vi.mock(import("../ProviderUpdatesAction"), async (original) => ({
  ...(await original()),
  ProviderUpdatesAction: (() => null) as never,
}));

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { EnvironmentProviderSettings } from "./ProviderSettingsPanel";

const environmentId = EnvironmentId.make("remote-device");
const codexId = ProviderInstanceId.make("codex");
const customId = ProviderInstanceId.make("codex_work");

function provider(): ServerProvider {
  return {
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-07-24T12:00:00.000Z",
    models: [{ slug: "chosen", name: "Chosen", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    versionAdvisory: {
      status: "behind_latest",
      currentVersion: "1.0.0",
      latestVersion: "1.1.0",
      updateCommand: "pnpm add -g @openai/codex@latest",
      canUpdate: true,
      checkedAt: "2026-07-24T12:00:00.000Z",
      message: "Update available.",
    },
  };
}

const setProviders = (providers: ReadonlyArray<ServerProvider>) =>
  act(async () => appAtomRegistry.set(state.providers, providers));

const setProviderAuth = (auth: ProviderAuthState | null) =>
  act(async () => {
    state.providerAuth = auth;
    for (const listener of queryListeners) listener();
  });

const setProviderInstall = (installation: ProviderInstallState | null) =>
  act(async () => {
    state.providerInstall = installation;
    for (const listener of queryListeners) listener();
  });

function panel(options?: {
  readonly readOnly?: boolean;
  readonly targetInstanceId?: ProviderInstanceId;
}) {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <div className="@container/providers">
        <EnvironmentProviderSettings
          environmentId={environmentId}
          environmentLabel="Remote device"
          {...(options?.readOnly === undefined ? {} : { readOnly: options.readOnly })}
          {...(options?.targetInstanceId === undefined
            ? {}
            : { targetInstanceId: options.targetInstanceId })}
        />
      </div>
    </RegistryContext.Provider>
  );
}

// The section header and the end of the provider list both offer Add provider.

async function setup() {
  await page.viewport(1280, 900);
  state.settings = DEFAULT_UNIFIED_SETTINGS;
  state.canManageProviders = true;
  state.canWriteSettings = true;
  state.searchTargetId = null;
  state.providerAuth = null;
  state.providerInstall = null;
  state.readEnvironmentIds = [];
  state.updateEnvironmentIds = [];
  state.mutationEnvironmentIds = [];
  state.updateSettings.mockReset();
  state.updateModelPreferences.mockReset();
  state.toggleFavorite.mockReset();
  state.mutateProviderInstance.mockReset().mockResolvedValue(AsyncResult.success({}));
  state.confirm.mockReset().mockResolvedValue(false);
  state.showContextMenu.mockReset().mockResolvedValue(null);
  state.openExternal.mockReset().mockResolvedValue(undefined);
  state.refresh.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.updateProvider.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.uninstall.mockReset().mockResolvedValue(AsyncResult.success({}));
  state.acceptUrlAuth.mockReset().mockResolvedValue(AsyncResult.success({ accepted: true }));
  state.startAuth.mockReset().mockResolvedValue({
    _tag: "Success",
    value: {
      instanceId: codexId,
      phase: "starting",
      flowId: "flow-1",
      authorizationUrl: null,
      expiresAt: null,
      message: null,
    },
  });
  await setProviders([]);
}

describe("EnvironmentProviderSettings routing", () => {
  it.each(["hermes", "openclaw"] as const)(
    "renders the persisted %s logo without enabling the provider",
    async (command) => {
      await setup();
      const instanceId = ProviderInstanceId.make(`acpRegistry_${command}`);
      state.settings = {
        ...DEFAULT_UNIFIED_SETTINGS,
        providerInstances: {
          [instanceId]: {
            driver: ProviderDriverKind.make("acpRegistry"),
            enabled: false,
            displayName: "Renamed local agent",
            config: { source: "local", commandPath: `/opt/bin/${command}`, commandArgs: ["acp"] },
          },
        },
      };
      await using _screen = await render(panel({ targetInstanceId: instanceId }));
      const logos = [...document.querySelectorAll("img")].filter((image) =>
        image.src.includes(`${command}.png`),
      );
      expect(logos.length).toBeGreaterThan(0);
      expect(state.updateSettings).not.toHaveBeenCalled();
      expect(state.mutateProviderInstance).not.toHaveBeenCalled();
    },
  );

  it("does not substitute another account when the requested instance was removed", async () => {
    await setup();
    await setProviders([provider()]);
    await using _screen = await render(panel({ targetInstanceId: customId }));
    await expect
      .element(page.getByText("This provider instance is no longer available on this device."))
      .toBeVisible();
    expect(state.updateSettings).not.toHaveBeenCalled();
  });

  it("updates one provider instance without sending a stale whole map", async () => {
    await setup();
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [customId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          displayName: "Work",
        },
      },
    };
    await using _screen = await render(panel());
    await userEvent.click(page.getByRole("switch", { name: "Enable Work" }).first());

    expect(state.mutateProviderInstance).toHaveBeenCalledWith(
      {
        operation: "upsert",
        instanceId: customId,
        instance: { driver: ProviderDriverKind.make("codex"), enabled: false, displayName: "Work" },
      },
      {},
    );
  });

  it("shows Baseten in the OpenClaw editor without publishing an environment row", async () => {
    await setup();
    const id = ProviderInstanceId.make("acpRegistry_openclaw");
    const openRouter = {
      name: ProviderInstanceEnvironmentVariableName.make("OPEN_ROUTER_API_KEY"),
      sensitive: true,
      value: "",
      valueRedacted: true,
    };
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [id]: {
          driver: ProviderDriverKind.make("acpRegistry"),
          displayName: "OpenClaw",
          environment: [openRouter],
        },
      },
    };
    await using screen = await render(panel({ targetInstanceId: id }));
    await expect.element(screen.getByText("Not configured in Kilne")).toBeVisible();
    await expect.element(screen.getByLabelText("Baseten API key")).toBeDisabled();
    expect(state.mutateProviderInstance).not.toHaveBeenCalled();
    expect(state.updateSettings).not.toHaveBeenCalled();
    expect(state.settings.providerInstances[id]?.environment).toEqual([openRouter]);
  });

  it("routes explicit ACP browser authentication consent to the selected environment", async () => {
    await setup();
    const instanceId = ProviderInstanceId.make("acpRegistry_antigravity");
    const action = {
      elicitationId: "google-login-1",
      url: "https://accounts.google.com/login",
      message: "Continue with Google",
    };
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [instanceId]: {
          driver: ProviderDriverKind.make("acpRegistry"),
          enabled: true,
          config: { agentId: "antigravity" },
        },
      },
    };
    await setProviders([
      {
        ...provider(),
        instanceId,
        driver: ProviderDriverKind.make("acpRegistry"),
        auth: { status: "unauthenticated", action },
      },
    ]);
    await using _screen = await render(panel({ targetInstanceId: instanceId }));
    const link = page.getByRole("link", { name: "Continue authentication" });
    link.element().addEventListener("click", (event) => event.preventDefault());
    await userEvent.click(link);

    expect(state.acceptUrlAuth).toHaveBeenCalledWith({
      environmentId,
      input: { instanceId, elicitationId: action.elicitationId },
    });
  });

  it("lets a signed-out managed Codex account switch to the existing CLI", async () => {
    await setup();
    const codex = ProviderDriverKind.make("codex");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: {
          driver: codex,
          enabled: true,
          config: { enabled: true, setupMode: "managed" },
        },
      },
    };
    state.providerAuth = {
      instanceId: codexId,
      phase: "idle",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
      methods: [{ id: "chatgpt-profile:work", name: "Work", description: null, type: "agent" }],
    };
    await setProviders([
      {
        ...provider(),
        auth: { status: "unauthenticated" },
        setup: { canAuthenticate: true, canInstall: true },
      },
    ]);
    await using _screen = await render(panel({ targetInstanceId: codexId }));
    await expect.element(page.getByRole("button", { name: "Reconnect account" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Use existing CLI" }).element());

    expect(state.mutateProviderInstance).toHaveBeenCalledWith(
      {
        operation: "upsert",
        instanceId: codexId,
        instance: {
          driver: codex,
          enabled: true,
          config: { enabled: true, setupMode: "existing" },
        },
      },
      {},
    );
  });
});

describe("EnvironmentProviderSettings instance removal", () => {
  it("resets a configured default instance only once the user confirms", async () => {
    await setup();
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: { binaryPath: "/opt/codex/bin/codex" },
        },
      },
    };
    await setProviders([provider()]);
    await using _screen = await render(panel({ targetInstanceId: codexId }));
    const reset = page.getByRole("button", { name: "Reset Codex provider settings to default" });
    await userEvent.click(reset);

    expect(state.mutateProviderInstance).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledOnce();

    state.confirm.mockResolvedValue(true);
    await userEvent.click(reset);
    await vi.waitFor(() =>
      expect(state.mutateProviderInstance).toHaveBeenCalledWith({
        operation: "remove",
        instanceId: codexId,
      }),
    );
  });

  it("warns that resetting an enabled default-off provider turns it off", async () => {
    await setup();
    const antigravityId = ProviderInstanceId.make("antigravity");
    const antigravity = ProviderDriverKind.make("antigravity");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [antigravityId]: {
          driver: antigravity,
          enabled: true,
          config: { binaryPath: "/opt/antigravity/bin/agy" },
        },
      },
    };
    await setProviders([{ ...provider(), instanceId: antigravityId, driver: antigravity }]);
    await using _screen = await render(panel({ targetInstanceId: antigravityId }));
    await userEvent.click(page.getByRole("button", { name: /^Reset .* provider settings/ }));

    expect(state.confirm).toHaveBeenCalledWith(
      expect.stringContaining("It will also be turned off."),
      {
        variant: "destructive",
      },
    );
    expect(state.mutateProviderInstance).not.toHaveBeenCalled();
  });

  it("deletes a custom instance only once the user confirms", async () => {
    await setup();
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [customId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
    };
    await using _screen = await render(panel({ targetInstanceId: customId }));
    const remove = page.getByRole("button", { name: `Delete instance ${customId}` });
    await userEvent.click(remove);

    expect(state.mutateProviderInstance).not.toHaveBeenCalled();
    expect(state.confirm).toHaveBeenCalledOnce();

    state.confirm.mockResolvedValue(true);
    await userEvent.click(remove);
    await vi.waitFor(() =>
      expect(state.mutateProviderInstance).toHaveBeenCalledWith({
        operation: "remove",
        instanceId: customId,
      }),
    );
  });

  it("removes a default-on provider via right-click without removing the dirty Reset button", async () => {
    await setup();
    const codex = ProviderDriverKind.make("codex");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: {
          driver: codex,
          enabled: true,
          config: { binaryPath: "/opt/codex/bin/codex" },
        },
      },
    };
    await setProviders([provider()]);
    await using screen = await render(panel({ targetInstanceId: codexId }));

    await expect
      .element(page.getByRole("button", { name: "Reset Codex provider settings to default" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: `Delete instance ${codexId}` }))
      .toBeVisible();

    state.showContextMenu.mockResolvedValueOnce("remove");
    state.confirm.mockResolvedValueOnce(true);
    const rowButton = page.getByRole("button", { name: "Select Codex" }).element();
    await act(async () => {
      rowButton.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 20,
          clientY: 20,
        }),
      );
    });

    expect(state.showContextMenu).toHaveBeenCalledWith(
      [{ id: "remove", label: "Remove", destructive: true }],
      { x: 20, y: 20 },
    );
    await vi.waitFor(() =>
      expect(state.mutateProviderInstance).toHaveBeenCalledWith(
        {
          operation: "upsert",
          instanceId: codexId,
          instance: {
            driver: codex,
            enabled: false,
            hidden: true,
            config: { enabled: false, hidden: true },
          },
        },
        { textGenerationModelSelection: DEFAULT_UNIFIED_SETTINGS.textGenerationModelSelection },
      ),
    );

    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: {
          driver: codex,
          enabled: false,
          hidden: true,
          config: { enabled: false, hidden: true },
        },
      },
    };
    await screen.rerender(panel());
    expect(document.querySelector('[aria-label="Select Codex"]')).toBeNull();
  });

  it("removes a default-off provider via right-click context menu using remove", async () => {
    await setup();
    const antigravityId = ProviderInstanceId.make("antigravity");
    const antigravity = ProviderDriverKind.make("antigravity");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [antigravityId]: {
          driver: antigravity,
          enabled: true,
        },
      },
    };
    await setProviders([
      provider(),
      { ...provider(), instanceId: antigravityId, driver: antigravity },
    ]);
    await using _screen = await render(panel({ targetInstanceId: codexId }));

    state.showContextMenu.mockResolvedValueOnce("remove");
    state.confirm.mockResolvedValueOnce(true);
    const rowButton = page.getByRole("button", { name: "Select Antigravity" }).element();
    await act(async () => {
      rowButton.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 12,
          clientY: 16,
        }),
      );
    });

    await vi.waitFor(() =>
      expect(state.mutateProviderInstance).toHaveBeenCalledWith({
        operation: "remove",
        instanceId: antigravityId,
      }),
    );
  });
});

describe("EnvironmentProviderSettings toggle-on auto OAuth", () => {
  it("selects Claude and starts OAuth when toggling ON an unauthenticated instance", async () => {
    await setup();
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const claude = ProviderDriverKind.make("claudeAgent");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [claudeId]: { driver: claude, enabled: false },
      },
    };
    state.providerAuth = {
      instanceId: claudeId,
      phase: "idle",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
    };
    const disabledClaude: ServerProvider = {
      ...provider(),
      instanceId: claudeId,
      driver: claude,
      enabled: false,
      installed: false,
      status: "warning",
      auth: { status: "unknown" },
      setup: { canAuthenticate: false, canInstall: false },
    };
    await setProviders([provider(), disabledClaude]);
    await using _screen = await render(panel({ targetInstanceId: codexId }));

    await userEvent.click(page.getByRole("switch", { name: "Enable Claude" }).first());
    expect(state.mutateProviderInstance).toHaveBeenCalledWith(
      {
        operation: "upsert",
        instanceId: claudeId,
        instance: { driver: claude, enabled: true },
      },
      {},
    );
    await expect
      .element(page.getByRole("button", { name: "Select Claude" }))
      .toHaveAttribute("aria-pressed", "true");

    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [claudeId]: { driver: claude, enabled: true },
      },
    };
    await setProviders([
      provider(),
      {
        ...disabledClaude,
        enabled: true,
        installed: true,
        status: "error",
        auth: { status: "unauthenticated" },
        setup: { canAuthenticate: true, canInstall: false },
      },
    ]);

    await vi.waitFor(() =>
      expect(state.startAuth).toHaveBeenCalledWith({
        environmentId,
        input: { instanceId: claudeId, callbackMode: "client" },
      }),
    );
  });

  it("launches Codex OAuth and opens browser when toggled ON flow reaches waiting", async () => {
    await setup();
    const codex = ProviderDriverKind.make("codex");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: { driver: codex, enabled: false },
      },
    };
    state.providerAuth = {
      instanceId: codexId,
      phase: "idle",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
    };
    state.startAuth.mockResolvedValueOnce({
      _tag: "Success",
      value: {
        instanceId: codexId,
        phase: "starting",
        flowId: "flow-codex-1",
        authorizationUrl: null,
        expiresAt: null,
        message: null,
      },
    });
    const disabledCodex: ServerProvider = {
      ...provider(),
      enabled: false,
      installed: false,
      status: "warning",
      auth: { status: "unknown" },
      setup: { canAuthenticate: true, canInstall: false },
    };
    await setProviders([disabledCodex]);
    await using _screen = await render(panel({ targetInstanceId: codexId }));

    await userEvent.click(page.getByRole("switch", { name: "Enable Codex" }).first());
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [codexId]: { driver: codex, enabled: true },
      },
    };
    await setProviders([
      {
        ...disabledCodex,
        enabled: true,
        installed: true,
        status: "error",
        auth: { status: "unauthenticated" },
      },
    ]);

    await vi.waitFor(() =>
      expect(state.startAuth).toHaveBeenCalledWith({
        environmentId,
        input: { instanceId: codexId, callbackMode: "client" },
      }),
    );

    const authUrl = "https://auth.openai.com/oauth/authorize?state=test";
    await setProviderAuth({
      instanceId: codexId,
      phase: "waiting",
      flowId: "flow-codex-1",
      authorizationUrl: authUrl,
      expiresAt: null,
      message: null,
      interaction: {
        type: "browser",
        id: "browser",
        url: authUrl,
        requiresConsent: false,
        acceptsCallback: false,
      },
    });

    await vi.waitFor(() => expect(state.openExternal).toHaveBeenCalledWith(authUrl));
  });

  it("launches Antigravity Google OAuth when toggled ON with unknown auth", async () => {
    await setup();
    const antigravityId = ProviderInstanceId.make("antigravity");
    const antigravity = ProviderDriverKind.make("antigravity");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [antigravityId]: { driver: antigravity, enabled: false },
      },
    };
    state.providerAuth = {
      instanceId: antigravityId,
      phase: "idle",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
    };
    state.providerInstall = {
      driver: antigravity,
      operationId: null,
      phase: "idle",
      downloadedBytes: 0,
      totalBytes: null,
      version: "1.0.0",
      installedVersion: "1.0.0",
      canRemove: false,
      message: null,
    };
    const disabledAntigravity: ServerProvider = {
      ...provider(),
      instanceId: antigravityId,
      driver: antigravity,
      enabled: false,
      installed: false,
      status: "warning",
      auth: { status: "unknown" },
      setup: { canAuthenticate: true, canInstall: true },
    };
    await setProviders([provider(), disabledAntigravity]);
    await using _screen = await render(panel({ targetInstanceId: codexId }));

    await userEvent.click(page.getByRole("switch", { name: "Enable Antigravity" }).first());
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [antigravityId]: { driver: antigravity, enabled: true },
      },
    };
    await setProviderInstall({ ...state.providerInstall! });
    await setProviders([
      provider(),
      {
        ...disabledAntigravity,
        enabled: true,
        installed: true,
        status: "warning",
        auth: { status: "unknown" },
      },
    ]);

    await vi.waitFor(() =>
      expect(state.startAuth).toHaveBeenCalledWith({
        environmentId,
        input: { instanceId: antigravityId, callbackMode: "client" },
      }),
    );
  });

  it("does not launch OAuth when toggled ON already authenticated or toggled OFF", async () => {
    await setup();
    const claudeId = ProviderInstanceId.make("claudeAgent");
    const claude = ProviderDriverKind.make("claudeAgent");
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [claudeId]: { driver: claude, enabled: false },
      },
    };
    state.providerAuth = {
      instanceId: claudeId,
      phase: "idle",
      flowId: null,
      authorizationUrl: null,
      expiresAt: null,
      message: null,
    };
    await setProviders([
      {
        ...provider(),
        instanceId: claudeId,
        driver: claude,
        enabled: false,
        installed: false,
        status: "warning",
        auth: { status: "unknown" },
        setup: { canAuthenticate: false, canInstall: false },
      },
    ]);
    await using screen = await render(panel({ targetInstanceId: claudeId }));

    await userEvent.click(page.getByRole("switch", { name: "Enable Claude" }).first());
    state.settings = {
      ...DEFAULT_UNIFIED_SETTINGS,
      providerInstances: {
        [claudeId]: { driver: claude, enabled: true },
      },
    };
    await setProviders([
      {
        ...provider(),
        instanceId: claudeId,
        driver: claude,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        setup: { canAuthenticate: true, canInstall: false },
      },
    ]);
    await screen.rerender(panel({ targetInstanceId: claudeId }));
    expect(state.startAuth).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("switch", { name: "Enable Claude" }).first());
    expect(state.startAuth).not.toHaveBeenCalled();
  });
});

describe("EnvironmentProviderSettings health check interval", () => {
  it("commits interval drafts and allows retrying rejected edits", async () => {
    await setup();
    await using _screen = await render(panel());
    const input = page.getByRole("textbox", { name: "Provider health check interval in seconds" });

    await userEvent.type(input, "{ArrowUp}{ArrowDown}");
    expect(
      state.updateSettings.mock.calls.map(([patch]) =>
        Duration.toSeconds(patch.backgroundActivity.overrides.providerHealthRefreshInterval),
      ),
    ).toEqual([330, 300]);
    state.updateSettings.mockClear();

    // Replacing 300 with 120 passes through 30, 3, an empty field, 1 and 12.
    await userEvent.type(input, "{Backspace}{Backspace}{Backspace}120");
    await expect.element(input).toHaveValue("120");
    expect(state.updateSettings).not.toHaveBeenCalled();

    await userEvent.tab();
    expect(
      state.updateSettings.mock.calls.map(([patch]) =>
        Duration.toSeconds(patch.backgroundActivity.overrides.providerHealthRefreshInterval),
      ),
    ).toEqual([120]);

    await act(() => state.updateSettings.mock.calls.at(-1)?.[1]?.onFailed?.());
    await expect.element(input).toHaveValue("300");
    await userEvent.type(input, "{Backspace}{Backspace}{Backspace}120");
    await userEvent.tab();
    expect(
      state.updateSettings.mock.calls.map(([patch]) =>
        Duration.toSeconds(patch.backgroundActivity.overrides.providerHealthRefreshInterval),
      ),
    ).toEqual([120, 120]);

    const rejectPrevious = state.updateSettings.mock.calls.at(-1)?.[1]?.onFailed;
    await userEvent.type(input, "{ArrowUp}");
    await act(() => rejectPrevious?.());
    await expect.element(input).toHaveValue("150");
  });

  it("restores the saved interval when a cleared field loses focus", async () => {
    await setup();
    await using _screen = await render(panel());
    const input = page.getByRole("textbox", { name: "Provider health check interval in seconds" });

    await userEvent.type(input, "{Backspace}{Backspace}{Backspace}");
    await userEvent.tab();

    await expect.element(input).toHaveValue("300");
    expect(state.updateSettings).not.toHaveBeenCalled();
  });
});
