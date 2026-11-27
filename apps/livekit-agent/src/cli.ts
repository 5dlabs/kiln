import * as NodeCrypto from "node:crypto";
import * as NodeURL from "node:url";
import { AgentServer, cli, initializeLogger, ServerOptions } from "@livekit/agents";
import { loadWorkerRuntimeConfig } from "./config.ts";
import { geminiSpeechKey, googleSpeechCredentials } from "./googleSpeech.ts";
import { DiagnosticTrace } from "./diagnostics.ts";

const WORKER_ENTRY_PATH = NodeURL.fileURLToPath(new URL("./worker.ts", import.meta.url));

function ensureEnvForChildProcesses(config: ReturnType<typeof loadWorkerRuntimeConfig>): void {
  process.env.LIVEKIT_URL = config.livekit.wsUrl;
  process.env.LIVEKIT_API_KEY = config.livekit.apiKey;
  process.env.LIVEKIT_API_SECRET = config.livekit.apiSecret;
  process.env.LIVEKIT_AGENT_NAME = config.agentName;
}

async function runServeMode(): Promise<void> {
  const config = loadWorkerRuntimeConfig(process.env);
  if (config.speech.provider === "gemini-live") {
    geminiSpeechKey(process.env);
  }
  if (config.speech.provider === "google-split") googleSpeechCredentials(process.env);
  ensureEnvForChildProcesses(config);

  initializeLogger({
    pretty: false,
    level: process.env.LIVEKIT_LOG_LEVEL?.trim() || "info",
  });

  const diagnostics = new DiagnosticTrace({
    correlationId:
      process.env.SUPERBOT_CORRELATION_ID?.trim() ||
      `worker-${NodeCrypto.randomUUID().slice(0, 8)}`,
    writeToStdout: true,
  });

  diagnostics.record("worker_starting", {
    details: {
      agentName: config.agentName,
      livekitUrl: config.livekit.wsUrl,
      livekitProject: config.livekit.projectName,
      credentialSource: config.livekit.source,
      t3BaseUrl: config.t3.baseUrl,
      t3ClientMode: config.t3.clientMode,
      authorizedThreadCount: config.t3.authorizedThreadIds.size,
      speechProvider: config.speech.provider,
      speechMetered: config.speech.provider !== "fixture",
    },
  });

  const server = new AgentServer(
    new ServerOptions({
      agent: WORKER_ENTRY_PATH,
      agentName: config.agentName,
      wsURL: config.livekit.wsUrl,
      apiKey: config.livekit.apiKey,
      apiSecret: config.livekit.apiSecret,
      numIdleProcesses: 1,
      port: 0,
    }),
  );

  (server.event as unknown as NodeJS.EventEmitter).on("worker_registered", (workerId: string) => {
    diagnostics.setContext({ workerId });
    diagnostics.record("worker_registered", {
      workerId,
      details: {
        agentName: config.agentName,
        livekitUrl: config.livekit.wsUrl,
        livekitProject: config.livekit.projectName,
        configuredSpeechProvider: config.speech.provider,
        mediaPlaybackActive: false,
      },
    });
  });

  const handleSignal = (signal: string) => {
    diagnostics.record("worker_closing", { details: { signal } });
    void server.close().finally(() => {
      diagnostics.record("worker_closed", { details: { signal } });
      process.exit(0);
    });
  };
  process.once("SIGINT", () => handleSignal("SIGINT"));
  process.once("SIGTERM", () => handleSignal("SIGTERM"));

  await server.run();
}

async function main(): Promise<void> {
  const mode = process.argv[2]?.trim();
  if (mode === "serve") {
    await runServeMode();
    return;
  }

  const config = loadWorkerRuntimeConfig(process.env);
  if (config.speech.provider === "gemini-live") {
    geminiSpeechKey(process.env);
  }
  if (config.speech.provider === "google-split") googleSpeechCredentials(process.env);
  ensureEnvForChildProcesses(config);

  cli.runApp(
    new ServerOptions({
      agent: WORKER_ENTRY_PATH,
      agentName: config.agentName,
      wsURL: config.livekit.wsUrl,
      apiKey: config.livekit.apiKey,
      apiSecret: config.livekit.apiSecret,
      numIdleProcesses: 1,
    }),
  );
}

void main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify({
      stage: "error",
      error: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exit(1);
});
