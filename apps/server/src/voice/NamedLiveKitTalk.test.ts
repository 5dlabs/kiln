import { describe, expect, it } from "vite-plus/test";
import { AgentDispatchClient, RoomServiceClient } from "livekit-server-sdk";
import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { makeNamedTalkOpener, NamedTalkStartupError } from "./NamedLiveKitTalk.ts";

describe("NamedLiveKitTalk runtime dependency and config regression", () => {
  it("resolves livekit-server-sdk and its @bufbuild/protobuf runtime dependency from apps/server", async () => {
    const protobuf = await import("@bufbuild/protobuf");
    expect(typeof protobuf.Message).toBe("function");
    expect(typeof AgentDispatchClient).toBe("function");
    expect(typeof RoomServiceClient).toBe("function");
    const dispatch = new AgentDispatchClient("https://example.livekit.cloud", "APIkey", "secret");
    const rooms = new RoomServiceClient("https://example.livekit.cloud", "APIkey", "secret");
    expect(typeof dispatch.createDispatch).toBe("function");
    expect(typeof rooms.deleteRoom).toBe("function");
  });

  it("fails closed with config stage on invalid worker key or non-absolute socket directory", async () => {
    const open = makeNamedTalkOpener();
    const controller = new AbortController();
    await expect(
      open({
        directory: "relative/path",
        workerKey: "not-hex",
        environmentId: "env-test",
        threadId: ThreadId.make("thread-test"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
        },
        title: "Test thread",
        url: "wss://example.livekit.cloud",
        apiKey: "APIkey",
        apiSecret: "secret",
        signal: controller.signal,
        nowSeconds: async () => 1,
        onRun: () => undefined,
        onAcknowledgment: () => undefined,
        submit: async () => ({ status: "completed", text: "" }),
        ended: () => undefined,
        audit: () => undefined,
      }),
    ).rejects.toMatchObject(new NamedTalkStartupError({ stage: "config" }));
  });
});
