import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { ProviderInstanceId } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { validateWorkerStartup } from "./cli.ts";
import {
  assertAuthorizedThreadId,
  isNamedDevTalkEnv,
  resolveSpeechProviderConfig,
} from "./config.ts";
import { redactSecretText } from "./diagnostics.ts";
import { connectNamedTalkWorker, NAMED_TALK_PROTOCOL } from "./namedTalkClient.ts";
import { createSpeechProviders, MeteredSpeechBlockedError } from "./speechProviders.ts";

const VALID_WORKER_KEY = "c".repeat(64);
const BASE_NAMED_ENV: NodeJS.ProcessEnv = {
  T3_DEV_NAMED_TALK_SOCKET_DIR: "/tmp/t3-named-talk-test",
  T3_DEV_NAMED_TALK_ENVIRONMENT_ID: "dev-env-1",
  T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
  SUPERBOT_ALLOW_METERED_SPEECH: "1",
};

const cleanupPaths: string[] = [];

afterEach(async () => {
  while (cleanupPaths.length > 0) {
    const target = cleanupPaths.pop()!;
    await NodeFSP.rm(target, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("Named Dev Talk Gemini Live worker config and dynamic session binding", () => {
  it("allows gemini-live on a named Dev Talk worker without a fixed T3_AUTHORIZED_THREAD_IDS pilot pin", () => {
    expect(isNamedDevTalkEnv(BASE_NAMED_ENV)).toBe(true);
    const speech = resolveSpeechProviderConfig({
      ...BASE_NAMED_ENV,
      T3_SPEECH_PROVIDER: "gemini-live",
    });
    expect(speech.provider).toBe("gemini-live");
    expect(speech.allowMeteredSpeech).toBe(true);
  });

  it("validates named Dev Talk worker startup without T3_GOOGLE_SPEECH_API_KEY or 1Password CLI (op) on PATH", () => {
    const startupEnv: NodeJS.ProcessEnv = {
      ...BASE_NAMED_ENV,
      T3_SPEECH_PROVIDER: "gemini-live",
      LIVEKIT_URL: "wss://fixture.livekit.cloud",
      LIVEKIT_API_KEY: "API_FIXTURE_KEY",
      LIVEKIT_API_SECRET: "API_FIXTURE_SECRET",
    };
    const startup = validateWorkerStartup(startupEnv);
    expect(startup.namedDevTalk).toBe(true);
    expect(startup.geminiKeySource).toBe("t3-settings-grant");
    expect(startup.config.speech.provider).toBe("gemini-live");

    // Verify in a clean subprocess with PATH stripped so `op` is completely unavailable.
    const cliUrl = new URL("./cli.ts", import.meta.url).href;
    const nodeBinDir = NodePath.dirname(process.execPath);
    const child = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { validateWorkerStartup } from ${JSON.stringify(cliUrl)}; const r = validateWorkerStartup(process.env); process.stdout.write(JSON.stringify({ namedDevTalk: r.namedDevTalk, geminiKeySource: r.geminiKeySource, provider: r.config.speech.provider }));`,
      ],
      {
        cwd: NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
        env: {
          PATH: nodeBinDir,
          ...startupEnv,
        },
        encoding: "utf8",
      },
    );
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({
      namedDevTalk: true,
      geminiKeySource: "t3-settings-grant",
      provider: "gemini-live",
    });
  });

  it("forbids ElevenLabs, Chirp (google-split), fixture, and unset speech providers whenever named Dev Talk env is configured", () => {
    for (const provider of [undefined, "fixture", "google-split", "elevenlabs"] as const) {
      const env: NodeJS.ProcessEnv = {
        ...BASE_NAMED_ENV,
        ...(provider ? { T3_SPEECH_PROVIDER: provider } : {}),
        ELEVENLABS_API_KEY: "sk_test_should_never_be_used",
      };
      expect(() => resolveSpeechProviderConfig(env)).toThrow(
        /Named Dev Talk only supports T3_SPEECH_PROVIDER="gemini-live"/i,
      );
    }
  });

  it("fails closed for gemini-live when metered speech, socket dir, env id, worker key, or no-token invariant is violated", () => {
    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        SUPERBOT_ALLOW_METERED_SPEECH: "0",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");

    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_DEV_NAMED_TALK_SOCKET_DIR: "relative/dir",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");

    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_DEV_NAMED_TALK_WORKER_KEY: "not-a-64-hex-key",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");

    expect(() =>
      resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_AUTH_TOKEN: "should-not-exist-on-named-worker",
        T3_SPEECH_PROVIDER: "gemini-live",
      }),
    ).toThrow("Google speech requires an explicitly authorized named Dev Talk worker.");
  });

  it("consumes explicit grant Gemini key, preserves metered guard, and never falls back to ambient env credentials", () => {
    const previousEnv = {
      T3_GOOGLE_SPEECH_API_KEY: process.env.T3_GOOGLE_SPEECH_API_KEY,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
    };
    const ambientKey = `AIza${"z".repeat(35)}`;
    const grantKey = `AIza${"g".repeat(35)}`;
    process.env.T3_GOOGLE_SPEECH_API_KEY = ambientKey;
    process.env.GEMINI_API_KEY = ambientKey;
    process.env.GOOGLE_API_KEY = ambientKey;
    try {
      const meteredConfig = resolveSpeechProviderConfig({
        ...BASE_NAMED_ENV,
        T3_SPEECH_PROVIDER: "gemini-live",
      });

      // Missing grant key fails closed even when ambient env keys are populated.
      expect(() =>
        createSpeechProviders(meteredConfig, undefined, {
          geminiApiKey: undefined,
          requireExplicitGeminiApiKey: true,
        }),
      ).toThrow("Google speech requires the approved Gemini key.");

      // Metered-call guard remains enforced even when a valid grant key is provided.
      expect(() =>
        createSpeechProviders({ ...meteredConfig, allowMeteredSpeech: false }, undefined, {
          geminiApiKey: grantKey,
          requireExplicitGeminiApiKey: true,
        }),
      ).toThrow(MeteredSpeechBlockedError);

      // Valid grant key succeeds and is immediately registered for redaction.
      const bundle = createSpeechProviders(meteredConfig, undefined, {
        geminiApiKey: grantKey,
        requireExplicitGeminiApiKey: true,
      });
      expect(bundle.provider).toBe("gemini-live");
      expect(bundle.metered).toBe(true);
      expect(redactSecretText(`leak check ${grantKey}`)).not.toContain(grantKey);
    } finally {
      for (const [k, v] of Object.entries(previousEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("keeps static thread allowlist fail-closed for standalone non-named mode", () => {
    expect(() => assertAuthorizedThreadId("thread-any", new Set())).toThrow(
      /empty \(fail-closed\)/,
    );
  });

  it("dynamically binds multiple different authorized threads, models, and rotated Gemini keys while redacting secrets and denying cross-thread access", async () => {
    const dir = await NodeFSP.mkdtemp("/tmp/t3-nt-");
    cleanupPaths.push(dir);
    await NodeFSP.chmod(dir, 0o700);
    const environmentId = "dev-env-dynamic";
    const env: NodeJS.ProcessEnv = {
      T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
      T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
    };

    const runOneDynamicSession = async (
      threadId: string,
      model: string,
      otherThreadId: string,
      geminiApiKey: string,
    ) => {
      const correlationId = NodeCrypto.randomUUID();
      const room = `t3-talk-${correlationId}`;
      const socketPath = NodePath.join(dir, correlationId);
      const receivedReady = Promise.withResolvers<Record<string, unknown>>();
      const server = NodeNet.createServer((socket) => {
        let buffer = "";
        socket.setEncoding("utf8").on("data", (chunk: string) => {
          buffer += chunk;
          let idx: number;
          while ((idx = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 1);
            const frame = JSON.parse(line) as Record<string, unknown>;
            if (frame.type === "claim") {
              expect(frame.environmentId).toBe(environmentId);
              expect(frame.threadId).toBe(threadId);
              expect(frame.key).toBe(VALID_WORKER_KEY);
              socket.write(
                JSON.stringify({
                  type: "grant",
                  browserIdentity: `talk-${correlationId}`,
                  environmentId,
                  threadId,
                  title: `Title for ${threadId}`,
                  modelSelection: {
                    instanceId: ProviderInstanceId.make("provider-a"),
                    model,
                  },
                  geminiApiKey,
                }) + "\n",
              );
            } else if (frame.type === "ready") {
              receivedReady.resolve(frame);
            }
          }
        });
      });
      await new Promise<void>((resolve) => server.listen(socketPath, resolve));
      let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      try {
        job = await connectNamedTalkWorker(
          {
            protocol: NAMED_TALK_PROTOCOL,
            correlationId,
            environmentId,
            threadId,
          },
          room,
          env,
        );
        expect(job.threadId).toBe(threadId);
        expect(job.geminiApiKey).toBe(geminiApiKey);
        expect(redactSecretText(`grant secret ${geminiApiKey}`)).not.toContain(geminiApiKey);
        const verified = await job.client.verifyThreadAccess(threadId);
        expect(verified.threadId).toBe(threadId);
        expect(verified.modelSelection.model).toBe(model);
        await expect(job.client.verifyThreadAccess(otherThreadId)).rejects.toThrow("unavailable");
        await expect(
          job.client.submitTurn({ threadId: otherThreadId, text: "Cross-thread probe" }),
        ).rejects.toThrow("unavailable");
        job.ready(
          () => undefined,
          () => undefined,
          "gemini-live",
        );
        expect(await receivedReady.promise).toEqual({ type: "ready", speechMode: "gemini-live" });
      } finally {
        await job?.client.close().catch(() => undefined);
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    };

    await runOneDynamicSession(
      "thread-first-session",
      "gemini-4-neon",
      "thread-second-session",
      `AIza${"m".repeat(35)}`,
    );
    await runOneDynamicSession(
      "thread-second-session",
      "claude-sonnet-4-6",
      "thread-first-session",
      `AQ.Ab8RN6${"n".repeat(44)}`,
    );

    // Rejects wrong environmentId and malformed/empty threadId before connecting.
    const corr = NodeCrypto.randomUUID();
    await expect(
      connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          correlationId: corr,
          environmentId: "wrong-env",
          threadId: "thread-any",
        },
        `t3-talk-${corr}`,
        env,
      ),
    ).rejects.toThrow("binding");
    await expect(
      connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          correlationId: corr,
          environmentId,
          threadId: "   ",
        },
        `t3-talk-${corr}`,
        env,
      ),
    ).rejects.toThrow("binding");
  });

  it("receives initial grant geminiVoice and updates getGeminiVoice() live on voice frames", async () => {
    const dir = await NodeFSP.mkdtemp("/tmp/t3-nt-voice-");
    cleanupPaths.push(dir);
    await NodeFSP.chmod(dir, 0o700);
    const environmentId = "dev-env-voice";
    const threadId = "thread-voice-live";
    const correlationId = NodeCrypto.randomUUID();
    const room = `t3-talk-${correlationId}`;
    const socketPath = NodePath.join(dir, correlationId);
    const env: NodeJS.ProcessEnv = {
      T3_DEV_NAMED_TALK_SOCKET_DIR: dir,
      T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
      T3_DEV_NAMED_TALK_WORKER_KEY: VALID_WORKER_KEY,
    };

    let acceptedSocket: NodeNet.Socket | undefined;
    const readyReceived = Promise.withResolvers<void>();
    const server = NodeNet.createServer((socket) => {
      acceptedSocket = socket;
      let buffer = "";
      socket.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        let idx: number;
        while ((idx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          const frame = JSON.parse(line) as Record<string, unknown>;
          if (frame.type === "claim") {
            socket.write(
              JSON.stringify({
                type: "grant",
                browserIdentity: `talk-${correlationId}`,
                environmentId,
                threadId,
                title: "Superbot",
                modelSelection: {
                  instanceId: ProviderInstanceId.make("provider-a"),
                  model: "gemini-4-neon",
                },
                geminiApiKey: `AIza${"v".repeat(35)}`,
                geminiVoice: "Aoede",
              }) + "\n",
            );
          } else if (frame.type === "ready") {
            readyReceived.resolve();
          }
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
    try {
      job = await connectNamedTalkWorker(
        {
          protocol: NAMED_TALK_PROTOCOL,
          correlationId,
          environmentId,
          threadId,
        },
        room,
        env,
      );
      expect(job.geminiVoice).toBe("Aoede");
      expect(job.getGeminiVoice()).toBe("Aoede");

      const observed: Array<string | undefined> = [];
      let waitChange = Promise.withResolvers<void>();
      job.ready(
        () => undefined,
        () => undefined,
        "gemini-live",
        (voice) => {
          observed.push(voice);
          waitChange.resolve();
        },
      );
      await readyReceived.promise;

      acceptedSocket!.write(JSON.stringify({ type: "voice", voice: "Kore" }) + "\n");
      await waitChange.promise;
      expect(job.getGeminiVoice()).toBe("Kore");

      waitChange = Promise.withResolvers<void>();
      acceptedSocket!.write(JSON.stringify({ type: "voice", voice: "" }) + "\n");
      await waitChange.promise;
      expect(job.getGeminiVoice()).toBeUndefined();
      expect(observed).toEqual(["Kore", undefined]);
    } finally {
      await job?.client.close().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

