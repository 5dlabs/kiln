import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { vi } from "vite-plus/test";
import * as OpenClawDecision from "./OpenClawDecision.ts";

const transport = vi.hoisted(() => ({ run: vi.fn() }));
// Fault injection must not contact a provider or alter real gateway authentication.
vi.mock("node:child_process", () => ({ execFile: (...args: unknown[]) => transport.run(...args) }));

function setup(
  catalog: unknown,
  config: unknown = { config: { agents: { defaults: { decisionModel: "liquid-ai/d1-ultra" } } } },
  failure?: string,
) {
  transport.run
    .mockReset()
    .mockImplementation(
      (
        _executable,
        args: string[],
        _options,
        callback: (error: Error | null, output: string) => void,
      ) => {
        const response = args.includes("models.list") ? catalog : config;
        callback(
          failure ? new Error(failure) : null,
          typeof response === "string" ? response : JSON.stringify(response),
        );
      },
    );
  return Effect.gen(function* () {
    const service = yield* OpenClawDecision.OpenClawDecision;
    return yield* service.read({ profile: "test-profile" });
  }).pipe(
    Effect.provide(OpenClawDecision.layer),
    Effect.provideService(HostProcess.Environment, { T3CODE_OPENCLAW_CLI: "/official/openclaw" }),
  );
}

it.effect(
  "projects only Decision rows and reads configured selection without acquisition or inference",
  () =>
    Effect.gen(function* () {
      const models = [
        {
          provider: "liquid-ai",
          id: "d1-ultra",
          name: "Liquid AI d1 Ultra",
          pluginId: "liquid-ai",
          privateField: "discarded",
        },
      ];
      const result = yield* setup({ models: [{ id: "chat-only" }], decisionModels: models });
      expect(result).toEqual({
        decisionModel: "liquid-ai/d1-ultra",
        decisionModels: [
          {
            provider: "liquid-ai",
            id: "d1-ultra",
            name: "Liquid AI d1 Ultra",
            pluginId: "liquid-ai",
          },
        ],
      });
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

it.effect.each([undefined, []])(
  "accepts an empty published Decision catalog (%j), without chat fallback",
  (decisionModels) =>
    Effect.gen(function* () {
      expect(yield* setup({ models: [{ id: "chat" }], decisionModels }, { config: {} })).toEqual({
        decisionModel: null,
        decisionModels: [],
      });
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
    const error = yield* setup(catalog, config).pipe(Effect.flip);
    expect(error.reason).toBe("invalid-response");
    expect(JSON.stringify(error)).not.toContain("synthetic-sensitive-marker");
  }),
);

it.effect.each([
  "authentication refused: synthetic-sensitive-marker",
  "gateway unreachable: synthetic-sensitive-marker",
])("sanitizes transport failures: %s", (failure) =>
  Effect.gen(function* () {
    const error = yield* setup({}, undefined, failure).pipe(Effect.flip);
    expect(error.reason).toBe("unavailable");
    expect(JSON.stringify(error)).not.toContain("synthetic-sensitive-marker");
    expect(error.message).not.toContain("synthetic-sensitive-marker");
    expect(transport.run).toHaveBeenCalledTimes(1);
  }),
);

it.effect("rejects invalid profiles before spawning a CLI", () =>
  Effect.gen(function* () {
    transport.run.mockReset();
    const error = yield* Effect.gen(function* () {
      const service = yield* OpenClawDecision.OpenClawDecision;
      return yield* service.read({ profile: "../other-profile" }).pipe(Effect.flip);
    }).pipe(
      Effect.provide(OpenClawDecision.layer),
      Effect.provideService(HostProcess.Environment, { T3CODE_OPENCLAW_CLI: "/official/openclaw" }),
    );
    expect(error.reason).toBe("unavailable");
    expect(transport.run).not.toHaveBeenCalled();
  }),
);
