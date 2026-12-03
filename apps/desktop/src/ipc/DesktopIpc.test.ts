import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopIpc from "./DesktopIpc.ts";
import { registerAppRendererWindow } from "../window/AppRendererWindows.ts";

it.effect("answers only registered app top frames", () =>
  Effect.gen(function* () {
    const mainFrame = {};
    const botFrame = {};
    let destroyed = false;
    const unregister = yield* Effect.acquireRelease(
      Effect.sync(() =>
        registerAppRendererWindow({
          isDestroyed: () => destroyed,
          webContents: { id: 3, mainFrame: botFrame },
        } as unknown as Electron.BrowserWindow),
      ),
      (release) => Effect.sync(release),
    );
    const invoke = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    const sync = new Map<string, DesktopIpc.DesktopIpcSyncListener>();
    const ipc = yield* DesktopIpc.DesktopIpc.pipe(
      Effect.provide(
        DesktopIpc.layer({
          removeHandler: (channel) => void invoke.delete(channel),
          handle: (channel, listener) => void invoke.set(channel, listener),
          removeAllListeners: (channel) => void sync.delete(channel),
          on: (channel, listener) => void sync.set(channel, listener),
        }).pipe(
          Layer.provide(
            Layer.mock(ElectronWindow.ElectronWindow, {
              main: Effect.succeedSome({
                webContents: { id: 1, mainFrame },
              } as unknown as Electron.BrowserWindow),
            }),
          ),
        ),
      ),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: "token",
        payload: Schema.Void,
        result: Schema.String,
        handler: () => Effect.succeed("secret"),
      }),
    );
    yield* ipc.handleSync({ channel: "token-sync", handler: () => Effect.succeed("secret") });

    const senders = {
      app: { sender: { id: 1 }, senderFrame: mainFrame },
      bot: { sender: { id: 3 }, senderFrame: botFrame },
      botSubframe: { sender: { id: 3 }, senderFrame: {} },
      appSubframe: { sender: { id: 1 }, senderFrame: {} },
      previewGuest: { sender: { id: 2 }, senderFrame: {} },
    };
    const results: Record<string, unknown> = {};
    for (const [name, sender] of Object.entries(senders)) {
      const event = { ...sender, returnValue: "unset" as unknown };
      sync.get("token-sync")!(event);
      results[name] = [
        yield* Effect.promise(() =>
          Promise.resolve(invoke.get("token")!(sender, undefined)).catch(() => "rejected"),
        ),
        event.returnValue,
      ];
    }
    assert.deepEqual(results, {
      app: ["secret", "secret"],
      bot: ["secret", "secret"],
      botSubframe: ["rejected", undefined],
      appSubframe: ["rejected", undefined],
      previewGuest: ["rejected", undefined],
    });
    destroyed = true;
    assert.equal(
      yield* Effect.promise(() =>
        Promise.resolve(invoke.get("token")!(senders.bot, undefined)).catch(() => "rejected"),
      ),
      "rejected",
    );
    destroyed = false;
    unregister();
    assert.equal(
      yield* Effect.promise(() =>
        Promise.resolve(invoke.get("token")!(senders.bot, undefined)).catch(() => "rejected"),
      ),
      "rejected",
    );
  }).pipe(Effect.scoped),
);
