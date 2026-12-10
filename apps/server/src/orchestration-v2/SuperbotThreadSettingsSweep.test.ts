import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ServerSettings as ServerSettingsType,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";

import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as SuperbotThreadSettingsSweep from "./SuperbotThreadSettingsSweep.ts";

function makeShell(
  id: ThreadId,
  archivedAt: DateTime.Utc | null = null,
): OrchestrationV2ThreadShell {
  return {
    id,
    archivedAt,
  } as unknown as OrchestrationV2ThreadShell;
}

describe("SuperbotThreadSettingsSweep", () => {
  it.effect(
    "clears dead global and per-project Superbot thread IDs while preserving live entries",
    () =>
      Effect.gen(function* () {
        const projectLive = ProjectId.make("project-live");
        const projectMissing = ProjectId.make("project-missing");
        const projectArchived = ProjectId.make("project-archived");
        const deadGlobal = ThreadId.make("mcp:launch:dead-global");
        const deadVoiceRouter = ThreadId.make("mcp:launch:dead-voice-router");
        const liveProjectThread = ThreadId.make("superbot:project:live");
        const missingProjectThread = ThreadId.make("superbot:project:missing");
        const archivedProjectThread = ThreadId.make("superbot:project:archived");

        let currentSettings: ServerSettingsType = {
          ...DEFAULT_SERVER_SETTINGS,
          superbotThreadId: deadGlobal,
          voiceRouterThreadId: deadVoiceRouter,
          superbotThreadIdsByProject: {
            [projectLive]: liveProjectThread,
            [projectMissing]: missingProjectThread,
            [projectArchived]: archivedProjectThread,
          },
        };
        const patches: Array<ServerSettingsPatch> = [];

        const shells = new Map<ThreadId, OrchestrationV2ThreadShell | null>([
          [deadGlobal, null],
          [deadVoiceRouter, null],
          [liveProjectThread, makeShell(liveProjectThread, null)],
          [missingProjectThread, null],
          [
            archivedProjectThread,
            makeShell(archivedProjectThread, DateTime.makeUnsafe("2026-12-01T00:00:00.000Z")),
          ],
        ]);

        const testLayer = Layer.mergeAll(
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadShell: (threadId) => Effect.succeed(shells.get(threadId) ?? null),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.sync(() => currentSettings),
            updateSettings: (patch) =>
              Effect.sync(() => {
                patches.push(patch);
                currentSettings = applyServerSettingsPatch(currentSettings, patch);
                return currentSettings;
              }),
          }),
        );

        yield* SuperbotThreadSettingsSweep.sweep.pipe(Effect.provide(testLayer));

        expect(patches).toEqual([
          {
            superbotThreadId: null,
            voiceRouterThreadId: null,
            superbotThreadIdsByProject: {
              [projectMissing]: null,
              [projectArchived]: null,
            },
          },
        ]);
        expect(currentSettings.superbotThreadId).toBeNull();
        expect(currentSettings.voiceRouterThreadId).toBeNull();
        expect(currentSettings.superbotThreadIdsByProject).toEqual({
          [projectLive]: liveProjectThread,
        });
      }),
  );

  it.effect("does not update settings when all configured Superbot thread IDs are live", () =>
    Effect.gen(function* () {
      const projectLive = ProjectId.make("project-live");
      const liveGlobal = ThreadId.make("superbot:global");
      const liveProjectThread = ThreadId.make("superbot:project:live");

      const currentSettings: ServerSettingsType = {
        ...DEFAULT_SERVER_SETTINGS,
        superbotThreadId: liveGlobal,
        voiceRouterThreadId: null,
        superbotThreadIdsByProject: {
          [projectLive]: liveProjectThread,
        },
      };
      const patches: Array<ServerSettingsPatch> = [];

      const testLayer = Layer.mergeAll(
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: (threadId) => Effect.succeed(makeShell(threadId, null)),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed(currentSettings),
          updateSettings: (patch) =>
            Effect.sync(() => {
              patches.push(patch);
              return applyServerSettingsPatch(currentSettings, patch);
            }),
        }),
      );

      yield* SuperbotThreadSettingsSweep.sweep.pipe(Effect.provide(testLayer));

      expect(patches).toEqual([]);
    }),
  );

  it.effect("aborts without mutating settings if projection lookup fails", () =>
    Effect.gen(function* () {
      const liveGlobal = ThreadId.make("superbot:global");
      const currentSettings: ServerSettingsType = {
        ...DEFAULT_SERVER_SETTINGS,
        superbotThreadId: liveGlobal,
        voiceRouterThreadId: null,
        superbotThreadIdsByProject: {},
      };
      const patches: Array<ServerSettingsPatch> = [];

      const testLayer = Layer.mergeAll(
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: () => Effect.fail("sqlite-busy" as never),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed(currentSettings),
          updateSettings: (patch) =>
            Effect.sync(() => {
              patches.push(patch);
              return applyServerSettingsPatch(currentSettings, patch);
            }),
        }),
      );

      yield* SuperbotThreadSettingsSweep.sweep.pipe(Effect.provide(testLayer));

      expect(patches).toEqual([]);
    }),
  );
});
