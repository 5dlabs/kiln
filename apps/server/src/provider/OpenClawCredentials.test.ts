import {
  DEFAULT_SERVER_SETTINGS,
  OpenClawCredentialInput,
  OpenClawCredentialStatus,
  ProviderDriverKind,
  ProviderInstanceId,
  SecretProviderId,
  SecretProviderKind,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { vi } from "vite-plus/test";
import { make } from "./OpenClawCredentials.ts";
import {
  createCredentialReference,
  keychainAccount,
  openClawKeychain,
  resolveOpenClawExecSecret,
  type Credential,
} from "./OpenClawKeychain.ts";

vi.mock("@napi-rs/keyring", () => {
  const entries = new Map<string, string>();
  return {
    AsyncEntry: class {
      readonly key: string;

      constructor(service: string, account: string) {
        this.key = JSON.stringify([service, account]);
      }

      async setPassword(value: string) {
        entries.set(this.key, value);
      }

      async getPassword() {
        return entries.get(this.key) ?? null;
      }
    },
  };
});

const encodeStatus = Schema.encodeEffect(OpenClawCredentialStatus);
const decodeInput = Schema.decodeSync(OpenClawCredentialInput);

const instanceId = ProviderInstanceId.make("fixture_local_acp");
const sourceId = SecretProviderId.make("vault");
const reference = { provider: sourceId, reference: "op://test/item/field" };
const fakeKey = "fixture-key-never-sent";
const fixtureInput = { instanceId, provider: "openrouter" } as const;

function fixture() {
  const records = new Map<string, Credential>();
  let importCount = 0;
  let rejectWrite = false;
  let importResult: string | undefined = fakeKey;
  let settings: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      [instanceId]: {
        driver: ProviderDriverKind.make("acpRegistry"),
        config: { source: "local", commandPath: "/isolated/bin/openclaw" },
      },
    },
    secretProviders: {
      [sourceId]: {
        kind: SecretProviderKind.make("one_password"),
        label: "Test vault",
        config: { account: "test" },
      },
    },
  };
  const keychain = {
    read: async (account: string) => records.get(account),
    write: async (account: string, credential: Credential) => {
      if (rejectWrite) throw new Error(credential.value);
      records.set(account, credential);
    },
  };
  const manage = make({
    stateDir: "/isolated/t3",
    getSettings: Effect.sync(() => settings),
    keychain,
    importSecret: () =>
      Effect.sync(() => {
        importCount += 1;
        return importResult;
      }),
  });
  return {
    records,
    keychain,
    manage,
    imports: () => importCount,
    failWrites: () => {
      rejectWrite = true;
    },
    failImport: () => {
      importResult = undefined;
    },
    removeInstance: () => {
      settings = { ...settings, providerInstances: {} };
    },
  };
}

describe("OpenClaw credentials", () => {
  it.effect.each(["openrouter", "baseten"] as const)(
    "imports %s once and resolves its pinned Gateway reference",
    (target) =>
      Effect.gen(function* () {
        const h = fixture();
        const input = { instanceId, provider: target };
        const imported = yield* h.manage({ ...input, action: { type: "import", reference } });
        expect(imported).toMatchObject({
          staged: { source: "one-password" },
          gatewayConfigured: "unknown",
          verified: false,
        });
        const encoded = yield* encodeStatus(imported);
        expect(JSON.stringify(encoded)).not.toContain(fakeKey);
        expect(JSON.stringify([...h.records.values()])).not.toContain(reference.reference);
        expect(yield* h.manage({ ...input, action: { type: "status" } })).toEqual(imported);
        const id = imported.staged!.referenceId;
        const provider = `t3-openclaw-${target}`;
        const request = { protocolVersion: 1, provider, ids: [id] };
        yield* Effect.promise(async () => {
          expect(await resolveOpenClawExecSecret(provider, id, request, h.keychain.read)).toEqual({
            protocolVersion: 1,
            values: { [id]: fakeKey },
          });
          await expect(
            resolveOpenClawExecSecret(
              provider,
              id,
              { ...request, ids: [id, "baseten/foreign"] },
              h.keychain.read,
            ),
          ).rejects.toThrow("Invalid OpenClaw credential request");
          await expect(
            resolveOpenClawExecSecret(
              provider,
              id,
              { ...request, provider: "existing-baseten" },
              h.keychain.read,
            ),
          ).rejects.toThrow("Invalid OpenClaw credential request");
          await expect(
            resolveOpenClawExecSecret(provider, id, request, async () => undefined),
          ).rejects.toThrow("OpenClaw credential is unavailable");
        });
        expect(h.imports()).toBe(1);
      }),
  );

  it.effect(
    "keeps an existing staged route resolvable when another credential fails to stage",
    () =>
      Effect.gen(function* () {
        const h = fixture();
        const account = keychainAccount("/isolated/t3", instanceId, "baseten");
        const id = createCredentialReference(account);
        h.records.set(account, { referenceId: id, source: "manual", value: fakeKey });
        h.failWrites();
        const reason = yield* h
          .manage({
            ...fixtureInput,
            action: { type: "save", value: Redacted.make(fakeKey) },
          })
          .pipe(Effect.flip);
        expect(reason.reason).toBe("unavailable");
        expect(JSON.stringify(reason)).not.toContain(fakeKey);
        expect(yield* h.manage({ ...fixtureInput, action: { type: "status" } })).toMatchObject({
          staged: null,
        });
        const rejected = yield* h
          .manage({
            ...fixtureInput,
            provider: "baseten",
            action: { type: "save", value: Redacted.make("another-fixture") },
          })
          .pipe(Effect.flip);
        expect(rejected.reason).toBe("already-staged");
        const provider = "t3-openclaw-baseten";
        const resolved = yield* Effect.promise(() =>
          resolveOpenClawExecSecret(
            provider,
            id,
            { protocolVersion: 1, provider, ids: [id] },
            h.keychain.read,
          ),
        );
        expect(resolved.values).toEqual({ [id]: fakeKey });
        expect(h.records.size).toBe(1);
      }),
  );

  it.effect(
    "keeps failed imports unstaged and rejects unconfigured instances before importing",
    () =>
      Effect.gen(function* () {
        const h = fixture();
        h.failImport();
        const input = { ...fixtureInput, action: { type: "import", reference } } as const;
        expect((yield* h.manage(input).pipe(Effect.flip)).reason).toBe("import");
        h.removeInstance();
        expect((yield* h.manage(input).pipe(Effect.flip)).reason).toBe("instance");
        expect(h.imports()).toBe(1);
        expect(h.records.size).toBe(0);
      }),
  );

  it.effect(
    "stages a manually entered Baseten key alongside an existing OpenRouter credential",
    () =>
      Effect.gen(function* () {
        const h = fixture();
        const saved = yield* h.manage({
          ...fixtureInput,
          action: { type: "save", value: Redacted.make(fakeKey) },
        });
        const before = [...h.records.entries()];
        const baseten = { instanceId, provider: "baseten" } as const;
        const rejected = yield* h
          .manage({
            ...baseten,
            action: { type: "save", value: Redacted.make("") },
          })
          .pipe(Effect.flip);
        expect(rejected.reason).toBe("invalid");
        expect([...h.records.entries()]).toEqual(before);

        const basetenKey = "fixture-baseten-key";
        const result = yield* h.manage({
          ...baseten,
          action: { type: "save", value: Redacted.make(basetenKey) },
        });
        const id = result.staged!.referenceId;
        const provider = "t3-openclaw-baseten";
        const resolved = yield* Effect.promise(() =>
          resolveOpenClawExecSecret(
            provider,
            id,
            { protocolVersion: 1, provider, ids: [id] },
            h.keychain.read,
          ),
        );
        expect(resolved.values).toEqual({ [id]: basetenKey });
        expect(h.imports()).toBe(0);
        expect(h.records.size).toBe(2);
        expect(yield* h.manage({ ...fixtureInput, action: { type: "status" } })).toEqual(saved);
      }),
  );

  it("round-trips a Baseten credential via its native Keychain account", async () => {
    const account = keychainAccount("/synthetic/native-adapter", instanceId, "baseten");
    const openrouter = keychainAccount("/synthetic/native-adapter", instanceId, "openrouter");
    expect(await openClawKeychain.read(account)).toBeUndefined();
    const credential = {
      referenceId: createCredentialReference(account),
      source: "manual",
      value: fakeKey,
    } as const;
    await openClawKeychain.write(account, credential);
    expect(await openClawKeychain.read(account)).toEqual(credential);
    expect(await openClawKeychain.read(openrouter)).toBeUndefined();
  });

  it("decodes a manual submission as redacted data", () => {
    const input = decodeInput({
      ...fixtureInput,
      action: { type: "save", value: fakeKey },
    });
    expect(input.action.type).toBe("save");
    expect(JSON.stringify(input)).not.toContain(fakeKey);
  });
});
