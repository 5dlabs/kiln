import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { vi } from "vite-plus/test";
import * as OpenClawDecision from "./OpenClawDecision.ts";

const transport = vi.hoisted(() => ({ run: vi.fn() }));
// Fault injection must not contact a provider or alter real gateway authentication.
vi.mock("node:child_process", () => ({ execFile: (...args: unknown[]) => transport.run(...args) }));

interface MockConfig {
  path?: string;
  valid?: boolean;
  hash?: string | null;
  configRevisionHash?: string | null;
  appliedConfigHash?: string | null;
  config: {
    agents?: {
      defaults?: {
        decisionModel?: unknown;
        model?: string;
      };
      entries?: Record<string, { decisionModel?: string }>;
    };
    gateway?: {
      reload?: {
        mode?: string;
      };
    };
  };
}

const DEFAULT_DECISION_MODELS = [
  {
    provider: "openrouter",
    id: "liquid/d1.2-ultra",
    name: "Liquid d1.2 Ultra",
    pluginId: "openrouter",
    privateField: "discarded",
  },
  {
    provider: "openrouter",
    id: "liquid/d1.2-fast",
    name: "Liquid d1.2 Fast",
    pluginId: "openrouter",
  },
];

function makeDefaultConfig(overrides?: Partial<MockConfig>): MockConfig {
  return {
    path: "/Users/example/.openclaw-test-profile/openclaw.json",
    valid: true,
    hash: "hash-v1",
    configRevisionHash: "rev-1",
    appliedConfigHash: "rev-1",
    config: {
      agents: {
        defaults: {
          decisionModel: "openrouter/liquid/d1.2-ultra",
          model: "anthropic/claude-opus-4-6",
        },
        entries: {
          triage: { decisionModel: "openrouter/liquid/d1.2-fast" },
        },
      },
      gateway: {
        reload: {
          mode: "hybrid",
        },
      },
    },
    ...overrides,
  };
}

function runWithService<A, E>(
  effect: Effect.Effect<A, E, OpenClawDecision.OpenClawDecision>,
  options?: OpenClawDecision.OpenClawDecisionOptions,
) {
  return effect.pipe(
    Effect.provide(OpenClawDecision.makeLayer(options)),
    Effect.provideService(HostProcess.Environment, { T3CODE_OPENCLAW_CLI: "/official/openclaw" }),
  );
}

function setupRead(
  catalog: unknown,
  config: unknown = makeDefaultConfig(),
  failure?: { message?: string; stderr?: string; stdout?: string },
  options?: OpenClawDecision.OpenClawDecisionOptions,
) {
  transport.run
    .mockReset()
    .mockImplementation(
      (
        _executable,
        args: string[],
        _options,
        callback: (error: Error | null, stdout: string, stderr: string) => void,
      ) => {
        const response = args.includes("models.list") ? catalog : config;
        if (failure) {
          callback(
            new Error(failure.message ?? "cli failed"),
            failure.stdout ?? "",
            failure.stderr ?? "",
          );
          return;
        }
        callback(null, typeof response === "string" ? response : JSON.stringify(response), "");
      },
    );
  return runWithService(
    Effect.gen(function* () {
      const service = yield* OpenClawDecision.OpenClawDecision;
      return yield* service.read({ profile: "test-profile" });
    }),
    options,
  );
}

it.effect(
  "projects only Decision rows and reads configured selection without acquisition or inference",
  () =>
    Effect.gen(function* () {
      const result = yield* setupRead({
        models: [{ provider: "anthropic", id: "claude-opus-4-6", chat: true }],
        decisionModels: DEFAULT_DECISION_MODELS,
      });
      expect(result.profile).toBe("test-profile");
      expect(result.decisionModel).toBe("openrouter/liquid/d1.2-ultra");
      expect(result.decisionModels).toEqual([
        {
          provider: "openrouter",
          id: "liquid/d1.2-ultra",
          name: "Liquid d1.2 Ultra",
          pluginId: "openrouter",
        },
        {
          provider: "openrouter",
          id: "liquid/d1.2-fast",
          name: "Liquid d1.2 Fast",
          pluginId: "openrouter",
        },
      ]);
      expect(result.configHash).toBe("hash-v1");
      expect(result.reloadMode).toBe("hybrid");
      expect(result.pendingRestart).toBe(false);
      expect(result.writable).toBe(true);
      expect(result.writeBlockedReason).toBeNull();
      // Raw config path must never leak to clients.
      expect(JSON.stringify(result)).not.toContain("/Users/example/.openclaw-test-profile");
      expect(transport.run.mock.calls.map(([command, args]) => [command, args])).toEqual([
        [
          "/official/openclaw",
          [
            "--profile",
            "test-profile",
            "gateway",
            "call",
            "models.list",
            "--json",
            "--timeout",
            "10000",
            "--params",
            '{"preparedOnly":true,"view":"all","includeDefaultModels":false}',
          ],
        ],
        [
          "/official/openclaw",
          [
            "--profile",
            "test-profile",
            "gateway",
            "call",
            "config.get",
            "--json",
            "--timeout",
            "10000",
          ],
        ],
      ]);
    }),
);

it.effect(
  "treats empty Decision catalog array as writable (for clearing) and missing array as unsupported",
  () =>
    Effect.gen(function* () {
      const emptyCatalog = yield* setupRead(
        { models: [{ id: "chat" }], decisionModels: [] },
        { hash: "hash-empty", valid: true, config: {} },
      );
      expect(emptyCatalog.decisionModel).toBeNull();
      expect(emptyCatalog.decisionModels).toEqual([]);
      expect(emptyCatalog.writable).toBe(true);

      const legacyCatalog = yield* setupRead(
        { models: [{ id: "chat" }] },
        { hash: "hash-legacy", valid: true, config: {} },
      );
      expect(legacyCatalog.decisionModels).toEqual([]);
      expect(legacyCatalog.writable).toBe(false);
      expect(legacyCatalog.writeBlockedReason).toBe("unsupported-runtime");
    }),
);

it.effect.each([
  { catalog: "not JSON: synthetic-sensitive-marker", config: { config: {} } },
  { catalog: { models: [] }, config: "not JSON: synthetic-sensitive-marker" },
  { catalog: {}, config: { config: {} } },
  { catalog: { models: [], decisionModels: [{ id: "incomplete" }] }, config: { config: {} } },
  { catalog: { models: [] }, config: { config: { agents: { defaults: { decisionModel: 123 } } } } },
])("rejects malformed responses rather than claiming decisions are off", ({ catalog, config }) =>
  Effect.gen(function* () {
    const error = yield* setupRead(catalog, config).pipe(Effect.flip);
    expect(error.reason).toBe("invalid-response");
    expect(JSON.stringify(error)).not.toContain("synthetic-sensitive-marker");
  }),
);

it.effect.each([
  { message: "authentication refused: synthetic-sensitive-marker", expected: "unauthorized" },
  { message: "gateway unreachable: synthetic-sensitive-marker", expected: "unavailable" },
])("sanitizes transport failures: $message", ({ message, expected }) =>
  Effect.gen(function* () {
    const error = yield* setupRead({}, undefined, { message, stderr: message }).pipe(Effect.flip);
    expect(error.reason).toBe(expected);
    expect(JSON.stringify(error)).not.toContain("synthetic-sensitive-marker");
    expect(error.message).not.toContain("synthetic-sensitive-marker");
    expect(transport.run).toHaveBeenCalledTimes(1);
  }),
);

it.effect("rejects invalid profiles before spawning a CLI", () =>
  Effect.gen(function* () {
    transport.run.mockReset();
    const error = yield* runWithService(
      Effect.gen(function* () {
        const service = yield* OpenClawDecision.OpenClawDecision;
        return yield* service.read({ profile: "../other-profile" }).pipe(Effect.flip);
      }),
    );
    expect(error.reason).toBe("unavailable");
    expect(transport.run).not.toHaveBeenCalled();
  }),
);

it.effect(
  "writes only agents.defaults.decisionModel via authenticated config.patch, preserves siblings/overrides, and verifies readback",
  () =>
    Effect.gen(function* () {
      const state = {
        hash: "hash-v1",
        configRevisionHash: "rev-1",
        appliedConfigHash: "rev-1",
        config: {
          agents: {
            defaults: {
              decisionModel: "openrouter/liquid/d1.2-ultra",
              model: "anthropic/claude-opus-4-6",
            } as { decisionModel?: string | null; model: string },
            entries: {
              triage: { decisionModel: "openrouter/liquid/d1.2-fast" },
            },
          },
          gateway: { reload: { mode: "hybrid" } },
        },
      };

      const patchPayloads: Array<unknown> = [];
      transport.run
        .mockReset()
        .mockImplementation(
          (
            _executable,
            args: string[],
            _options,
            callback: (error: Error | null, stdout: string, stderr: string) => void,
          ) => {
            if (args.includes("models.list")) {
              callback(
                null,
                JSON.stringify({
                  models: [{ provider: "anthropic", id: "claude-opus-4-6" }],
                  decisionModels: DEFAULT_DECISION_MODELS,
                }),
                "",
              );
              return;
            }
            if (args.includes("config.get")) {
              callback(
                null,
                JSON.stringify({
                  path: "/Users/example/.openclaw-test-profile/openclaw.json",
                  valid: true,
                  hash: state.hash,
                  configRevisionHash: state.configRevisionHash,
                  appliedConfigHash: state.appliedConfigHash,
                  config: state.config,
                }),
                "",
              );
              return;
            }
            if (args.includes("config.patch")) {
              const paramsIdx = args.indexOf("--params");
              const params = JSON.parse(args[paramsIdx + 1]!) as {
                raw: string;
                baseHash: string;
                response: string;
              };
              const rawPatch = JSON.parse(params.raw) as {
                agents: { defaults: { decisionModel: string | null } };
              };
              patchPayloads.push({ params, rawPatch });
              expect(params.baseHash).toBe(state.hash);
              expect(params.response).toBe("summary");
              expect(Object.keys(rawPatch)).toEqual(["agents"]);
              expect(Object.keys(rawPatch.agents)).toEqual(["defaults"]);
              expect(Object.keys(rawPatch.agents.defaults)).toEqual(["decisionModel"]);

              const next = rawPatch.agents.defaults.decisionModel;
              if (next === null) {
                delete state.config.agents.defaults.decisionModel;
              } else {
                state.config.agents.defaults.decisionModel = next;
              }
              state.hash = next === null ? "hash-v3" : "hash-v2";
              state.configRevisionHash = next === null ? "rev-3" : "rev-2";
              state.appliedConfigHash = state.configRevisionHash;
              callback(
                null,
                JSON.stringify({
                  ok: true,
                  hash: state.hash,
                  changedPaths: ["agents.defaults.decisionModel"],
                }),
                "",
              );
              return;
            }
            callback(new Error("unexpected method"), "", "");
          },
        );

      const loaded = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service.read({ profile: "test-profile" });
        }),
      );

      const saved = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service.write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-fast",
            baseHash: loaded.configHash!,
            catalogFingerprint: loaded.catalogFingerprint,
            profileFingerprint: loaded.profileFingerprint,
          });
        }),
      );

      expect(saved.applyState).toBe("applied");
      expect(saved.catalog.decisionModel).toBe("openrouter/liquid/d1.2-fast");
      expect(saved.catalog.configHash).toBe("hash-v2");
      // Sibling defaults and per-agent overrides preserved untouched.
      expect(state.config.agents.defaults.model).toBe("anthropic/claude-opus-4-6");
      expect(state.config.agents.entries.triage.decisionModel).toBe("openrouter/liquid/d1.2-fast");

      // Now clear back to null (decisions off).
      const cleared = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service.write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: null,
            baseHash: saved.catalog.configHash!,
            catalogFingerprint: saved.catalog.catalogFingerprint,
            profileFingerprint: saved.catalog.profileFingerprint,
          });
        }),
      );

      expect(cleared.applyState).toBe("applied");
      expect(cleared.catalog.decisionModel).toBeNull();
      expect(state.config.agents.defaults.model).toBe("anthropic/claude-opus-4-6");
      expect(state.config.agents.entries.triage.decisionModel).toBe("openrouter/liquid/d1.2-fast");
      expect(patchPayloads).toHaveLength(2);
    }),
);

it.effect(
  "rejects non-decision chat models, unknown IDs, and empty strings before config.patch",
  () =>
    Effect.gen(function* () {
      const loaded = yield* setupRead({
        models: [{ provider: "anthropic", id: "claude-opus-4-6" }],
        decisionModels: DEFAULT_DECISION_MODELS,
      });

      for (const badModel of [
        "anthropic/claude-opus-4-6",
        "openrouter/liquid/nonexistent",
        "d1.2-ultra",
        "",
      ]) {
        const error = yield* runWithService(
          Effect.gen(function* () {
            const service = yield* OpenClawDecision.OpenClawDecision;
            return yield* service
              .write({
                profile: "test-profile",
                expectedProfile: "test-profile",
                decisionModel: badModel,
                baseHash: loaded.configHash!,
                catalogFingerprint: loaded.catalogFingerprint,
                profileFingerprint: loaded.profileFingerprint,
              })
              .pipe(Effect.flip);
          }),
        );
        expect(error.reason).toBe("invalid-model");
      }
      expect(
        transport.run.mock.calls.some(([, args]) => (args as string[]).includes("config.patch")),
      ).toBe(false);
    }),
);

it.effect(
  "rejects unauthorized writes from managed policy or gateway operator denial without leaking secrets",
  () =>
    Effect.gen(function* () {
      const lockedRead = yield* setupRead(
        { models: [], decisionModels: DEFAULT_DECISION_MODELS },
        makeDefaultConfig(),
        undefined,
        { writesLocked: true },
      );
      expect(lockedRead.writable).toBe(false);
      expect(lockedRead.writeBlockedReason).toBe("managed-policy");

      transport.run.mockReset();
      const lockedWrite = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service
            .write({
              profile: "test-profile",
              expectedProfile: "test-profile",
              decisionModel: "openrouter/liquid/d1.2-fast",
              baseHash: lockedRead.configHash!,
              catalogFingerprint: lockedRead.catalogFingerprint,
              profileFingerprint: lockedRead.profileFingerprint,
            })
            .pipe(Effect.flip);
        }),
        { writesLocked: true },
      );
      expect(lockedWrite.reason).toBe("unauthorized");
      expect(transport.run).not.toHaveBeenCalled();

      // Gateway rejects config.patch with missing operator.admin scope.
      transport.run
        .mockReset()
        .mockImplementation(
          (
            _executable,
            args: string[],
            _options,
            callback: (error: Error | null, stdout: string, stderr: string) => void,
          ) => {
            if (args.includes("models.list")) {
              callback(
                null,
                JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
                "",
              );
              return;
            }
            if (args.includes("config.get")) {
              callback(null, JSON.stringify(makeDefaultConfig()), "");
              return;
            }
            callback(
              new Error("gateway call failed"),
              "",
              "missing scope operator.admin bearer=super-secret-token",
            );
          },
        );
      const deniedWrite = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service
            .write({
              profile: "test-profile",
              expectedProfile: "test-profile",
              decisionModel: "openrouter/liquid/d1.2-fast",
              baseHash: lockedRead.configHash!,
              catalogFingerprint: lockedRead.catalogFingerprint,
              profileFingerprint: lockedRead.profileFingerprint,
            })
            .pipe(Effect.flip);
        }),
      );
      expect(deniedWrite.reason).toBe("unauthorized");
      expect(JSON.stringify(deniedWrite)).not.toContain("super-secret-token");
    }),
);

it.effect("rejects wrong-profile mismatches before mutating", () =>
  Effect.gen(function* () {
    const loaded = yield* setupRead({
      models: [],
      decisionModels: DEFAULT_DECISION_MODELS,
    });
    transport.run.mockReset();

    const mismatch = yield* runWithService(
      Effect.gen(function* () {
        const service = yield* OpenClawDecision.OpenClawDecision;
        return yield* service
          .write({
            profile: "other-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-fast",
            baseHash: loaded.configHash!,
            catalogFingerprint: loaded.catalogFingerprint,
            profileFingerprint: loaded.profileFingerprint,
          })
          .pipe(Effect.flip);
      }),
    );
    expect(mismatch.reason).toBe("wrong-profile");
    expect(transport.run).not.toHaveBeenCalled();

    // Same profile name but underlying resolved config path changed.
    transport.run
      .mockReset()
      .mockImplementation(
        (
          _executable,
          args: string[],
          _options,
          callback: (error: Error | null, stdout: string, stderr: string) => void,
        ) => {
          if (args.includes("models.list")) {
            callback(
              null,
              JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
              "",
            );
            return;
          }
          callback(
            null,
            JSON.stringify(
              makeDefaultConfig({ path: "/Users/example/.openclaw-different/openclaw.json" }),
            ),
            "",
          );
        },
      );
    const pathMismatch = yield* runWithService(
      Effect.gen(function* () {
        const service = yield* OpenClawDecision.OpenClawDecision;
        return yield* service
          .write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-fast",
            baseHash: loaded.configHash!,
            catalogFingerprint: loaded.catalogFingerprint,
            profileFingerprint: loaded.profileFingerprint,
          })
          .pipe(Effect.flip);
      }),
    );
    expect(pathMismatch.reason).toBe("wrong-profile");
    expect(
      transport.run.mock.calls.some(([, args]) => (args as string[]).includes("config.patch")),
    ).toBe(false);
  }),
);

it.effect("rejects stale config (pre-check and lock-time CAS conflict) and stale catalog", () =>
  Effect.gen(function* () {
    const loaded = yield* setupRead({
      models: [],
      decisionModels: DEFAULT_DECISION_MODELS,
    });

    // 1. Pre-check stale config hash.
    transport.run
      .mockReset()
      .mockImplementation(
        (
          _executable,
          args: string[],
          _options,
          callback: (error: Error | null, stdout: string, stderr: string) => void,
        ) => {
          if (args.includes("models.list")) {
            callback(
              null,
              JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
              "",
            );
            return;
          }
          callback(null, JSON.stringify(makeDefaultConfig({ hash: "hash-concurrent-v2" })), "");
        },
      );
    const stalePrecheck = yield* runWithService(
      Effect.gen(function* () {
        const service = yield* OpenClawDecision.OpenClawDecision;
        return yield* service
          .write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-fast",
            baseHash: loaded.configHash!,
            catalogFingerprint: loaded.catalogFingerprint,
            profileFingerprint: loaded.profileFingerprint,
          })
          .pipe(Effect.flip);
      }),
    );
    expect(stalePrecheck.reason).toBe("stale-config");
    expect(
      transport.run.mock.calls.some(([, args]) => (args as string[]).includes("config.patch")),
    ).toBe(false);

    // 2. Lock-time CAS conflict inside config.patch.
    transport.run
      .mockReset()
      .mockImplementation(
        (
          _executable,
          args: string[],
          _options,
          callback: (error: Error | null, stdout: string, stderr: string) => void,
        ) => {
          if (args.includes("models.list")) {
            callback(
              null,
              JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
              "",
            );
            return;
          }
          if (args.includes("config.get")) {
            callback(null, JSON.stringify(makeDefaultConfig()), "");
            return;
          }
          callback(
            new Error("conflict"),
            "",
            "config changed since last load; re-run config.get and retry secret=raw-config-value",
          );
        },
      );
    const staleCas = yield* runWithService(
      Effect.gen(function* () {
        const service = yield* OpenClawDecision.OpenClawDecision;
        return yield* service
          .write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-fast",
            baseHash: loaded.configHash!,
            catalogFingerprint: loaded.catalogFingerprint,
            profileFingerprint: loaded.profileFingerprint,
          })
          .pipe(Effect.flip);
      }),
    );
    expect(staleCas.reason).toBe("stale-config");
    expect(JSON.stringify(staleCas)).not.toContain("raw-config-value");

    // 3. Stale catalog (Decision models changed).
    transport.run
      .mockReset()
      .mockImplementation(
        (
          _executable,
          args: string[],
          _options,
          callback: (error: Error | null, stdout: string, stderr: string) => void,
        ) => {
          if (args.includes("models.list")) {
            callback(
              null,
              JSON.stringify({ models: [], decisionModels: [DEFAULT_DECISION_MODELS[0]] }),
              "",
            );
            return;
          }
          callback(null, JSON.stringify(makeDefaultConfig()), "");
        },
      );
    const staleCatalog = yield* runWithService(
      Effect.gen(function* () {
        const service = yield* OpenClawDecision.OpenClawDecision;
        return yield* service
          .write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-ultra",
            baseHash: loaded.configHash!,
            catalogFingerprint: loaded.catalogFingerprint,
            profileFingerprint: loaded.profileFingerprint,
          })
          .pipe(Effect.flip);
      }),
    );
    expect(staleCatalog.reason).toBe("stale-catalog");
    expect(
      transport.run.mock.calls.some(([, args]) => (args as string[]).includes("config.patch")),
    ).toBe(false);
  }),
);

it.effect(
  "blocks reload.mode=restart and reports saved-restart-required when reload.mode=off",
  () =>
    Effect.gen(function* () {
      // 1. gateway.reload.mode = "restart" must never silently trigger a restart.
      const restartCfg = makeDefaultConfig({
        config: {
          agents: { defaults: { decisionModel: "openrouter/liquid/d1.2-ultra" } },
          gateway: { reload: { mode: "restart" } },
        },
      });
      const restartRead = yield* setupRead(
        { models: [], decisionModels: DEFAULT_DECISION_MODELS },
        restartCfg,
      );
      expect(restartRead.writable).toBe(false);
      expect(restartRead.writeBlockedReason).toBe("restart-policy");

      const restartWrite = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service
            .write({
              profile: "test-profile",
              expectedProfile: "test-profile",
              decisionModel: "openrouter/liquid/d1.2-fast",
              baseHash: restartRead.configHash!,
              catalogFingerprint: restartRead.catalogFingerprint,
              profileFingerprint: restartRead.profileFingerprint,
            })
            .pipe(Effect.flip);
        }),
      );
      expect(restartWrite.reason).toBe("restart-policy");
      expect(
        transport.run.mock.calls.some(([, args]) => (args as string[]).includes("config.patch")),
      ).toBe(false);

      // 2. gateway.reload.mode = "off" persists without restart and reports saved-restart-required.
      let currentModel = "openrouter/liquid/d1.2-ultra";
      let currentHash = "hash-off-1";
      let currentRev = "rev-off-1";
      const appliedRev = "rev-off-1";
      transport.run
        .mockReset()
        .mockImplementation(
          (
            _executable,
            args: string[],
            _options,
            callback: (error: Error | null, stdout: string, stderr: string) => void,
          ) => {
            if (args.includes("models.list")) {
              callback(
                null,
                JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
                "",
              );
              return;
            }
            if (args.includes("config.get")) {
              callback(
                null,
                JSON.stringify({
                  path: "/Users/example/.openclaw-test-profile/openclaw.json",
                  valid: true,
                  hash: currentHash,
                  configRevisionHash: currentRev,
                  appliedConfigHash: appliedRev,
                  config: {
                    agents: { defaults: { decisionModel: currentModel } },
                    gateway: { reload: { mode: "off" } },
                  },
                }),
                "",
              );
              return;
            }
            if (args.includes("config.patch")) {
              currentModel = "openrouter/liquid/d1.2-fast";
              currentHash = "hash-off-2";
              currentRev = "rev-off-2";
              callback(
                null,
                JSON.stringify({
                  ok: true,
                  hash: currentHash,
                  changedPaths: ["agents.defaults.decisionModel"],
                  sentinel: { persisted: true, payload: { stats: { requiresRestart: true } } },
                }),
                "",
              );
              return;
            }
            callback(new Error("unexpected"), "", "");
          },
        );

      const offRead = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service.read({ profile: "test-profile" });
        }),
      );
      expect(offRead.writable).toBe(true);
      expect(offRead.reloadMode).toBe("off");

      const offWrite = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service.write({
            profile: "test-profile",
            expectedProfile: "test-profile",
            decisionModel: "openrouter/liquid/d1.2-fast",
            baseHash: offRead.configHash!,
            catalogFingerprint: offRead.catalogFingerprint,
            profileFingerprint: offRead.profileFingerprint,
          });
        }),
      );
      expect(offWrite.applyState).toBe("saved-restart-required");
      expect(offWrite.catalog.pendingRestart).toBe(true);
      expect(offWrite.catalog.decisionModel).toBe("openrouter/liquid/d1.2-fast");
    }),
);

it.effect(
  "rejects unsupported runtimes, failed saves, and unverified post-save readback safely",
  () =>
    Effect.gen(function* () {
      const loaded = yield* setupRead({
        models: [],
        decisionModels: DEFAULT_DECISION_MODELS,
      });

      // 1. Gateway config invalid or missing hash.
      transport.run
        .mockReset()
        .mockImplementation(
          (
            _executable,
            args: string[],
            _options,
            callback: (error: Error | null, stdout: string, stderr: string) => void,
          ) => {
            if (args.includes("models.list")) {
              callback(
                null,
                JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
                "",
              );
              return;
            }
            callback(null, JSON.stringify(makeDefaultConfig({ valid: false })), "");
          },
        );
      const unsupported = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service
            .write({
              profile: "test-profile",
              expectedProfile: "test-profile",
              decisionModel: "openrouter/liquid/d1.2-fast",
              baseHash: loaded.configHash!,
              catalogFingerprint: loaded.catalogFingerprint,
              profileFingerprint: loaded.profileFingerprint,
            })
            .pipe(Effect.flip);
        }),
      );
      expect(unsupported.reason).toBe("unsupported-runtime");

      // 2. config.patch fails with ok: false.
      transport.run
        .mockReset()
        .mockImplementation(
          (
            _executable,
            args: string[],
            _options,
            callback: (error: Error | null, stdout: string, stderr: string) => void,
          ) => {
            if (args.includes("models.list")) {
              callback(
                null,
                JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
                "",
              );
              return;
            }
            if (args.includes("config.get")) {
              callback(null, JSON.stringify(makeDefaultConfig()), "");
              return;
            }
            callback(null, JSON.stringify({ ok: false }), "");
          },
        );
      const failedSave = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service
            .write({
              profile: "test-profile",
              expectedProfile: "test-profile",
              decisionModel: "openrouter/liquid/d1.2-fast",
              baseHash: loaded.configHash!,
              catalogFingerprint: loaded.catalogFingerprint,
              profileFingerprint: loaded.profileFingerprint,
            })
            .pipe(Effect.flip);
        }),
      );
      expect(failedSave.reason).toBe("save-failed");

      // 3. Post-save readback reports unchanged value -> post-save-unverified.
      transport.run
        .mockReset()
        .mockImplementation(
          (
            _executable,
            args: string[],
            _options,
            callback: (error: Error | null, stdout: string, stderr: string) => void,
          ) => {
            if (args.includes("models.list")) {
              callback(
                null,
                JSON.stringify({ models: [], decisionModels: DEFAULT_DECISION_MODELS }),
                "",
              );
              return;
            }
            if (args.includes("config.get")) {
              callback(null, JSON.stringify(makeDefaultConfig()), "");
              return;
            }
            callback(null, JSON.stringify({ ok: true, hash: "hash-v2" }), "");
          },
        );
      const unverified = yield* runWithService(
        Effect.gen(function* () {
          const service = yield* OpenClawDecision.OpenClawDecision;
          return yield* service
            .write({
              profile: "test-profile",
              expectedProfile: "test-profile",
              decisionModel: "openrouter/liquid/d1.2-fast",
              baseHash: loaded.configHash!,
              catalogFingerprint: loaded.catalogFingerprint,
              profileFingerprint: loaded.profileFingerprint,
            })
            .pipe(Effect.flip);
        }),
      );
      expect(unverified.reason).toBe("post-save-unverified");
    }),
);
