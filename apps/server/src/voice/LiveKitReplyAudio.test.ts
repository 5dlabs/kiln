import { describe, expect, it, vi } from "vite-plus/test";
import { bindLiveKitReplyAudio } from "./LiveKitReplyAudio.ts";

describe("LiveKitReplyAudio", () => {
  it("only publishes audio belonging to the bound requested response and tracks drain generation", () => {
    let generation = 1;
    const publish = vi.fn(() => generation);
    const clear = vi.fn(() => {
      generation++;
      return 320;
    });
    const replyAudio = bindLiveKitReplyAudio({ publish, clear });

    // Unsolicited audio before begin is dropped.
    expect(
      replyAudio.audio(new Int16Array([1, 2]), {
        type: "response.output_audio.delta",
        response_id: "resp-1",
      }),
    ).toEqual({ accepted: false });

    expect(replyAudio.begin("result-1")).toBe(true);
    expect(replyAudio.begin("result-2")).toBe(false);

    // Unsolicited response is flagged so bridge can cancel it.
    expect(
      replyAudio.event({
        type: "response.created",
        response: { id: "resp-unsolicited", metadata: null },
      }),
    ).toEqual({ kind: "unsolicited", responseId: "resp-unsolicited" });

    // Wrong resultId is ignored.
    expect(
      replyAudio.event({
        type: "response.created",
        response: { id: "resp-other", metadata: { t3: "say", t3ResultId: "other" } },
      }),
    ).toEqual({ kind: "none" });

    // Matching response binds.
    expect(
      replyAudio.event({
        type: "response.created",
        response: { id: "resp-1", metadata: { t3: "say", t3ResultId: "result-1" } },
      }),
    ).toEqual({ kind: "none" });
    expect(
      replyAudio.event({
        type: "response.output_item.added",
        response_id: "resp-1",
        item: { id: "item-1" },
      }),
    ).toEqual({ kind: "none" });

    // Cross-response and cross-item audio is rejected.
    expect(
      replyAudio.audio(new Int16Array([9]), {
        type: "response.output_audio.delta",
        response_id: "resp-other",
        item_id: "item-1",
      }),
    ).toEqual({ accepted: false });
    expect(
      replyAudio.audio(new Int16Array([9]), {
        type: "response.output_audio.delta",
        response_id: "resp-1",
        item_id: "item-other",
      }),
    ).toEqual({ accepted: false });

    // First and second matching audio frames publish.
    expect(
      replyAudio.audio(new Int16Array([10, 20]), {
        type: "response.output_audio.delta",
        response_id: "resp-1",
        item_id: "item-1",
        content_index: 0,
      }),
    ).toEqual({
      accepted: true,
      first: true,
      responseId: "resp-1",
      itemId: "item-1",
      contentIndex: 0,
    });
    expect(
      replyAudio.audio(new Int16Array([30, 40]), {
        type: "response.output_audio.delta",
        item_id: "item-1",
      }),
    ).toEqual({
      accepted: true,
      first: false,
      responseId: "resp-1",
      itemId: "item-1",
      contentIndex: 0,
    });
    expect(publish).toHaveBeenCalledTimes(2);

    // Completed response transitions to drain.
    expect(
      replyAudio.event({
        type: "response.done",
        response: { id: "resp-1", status: "completed" },
      }),
    ).toEqual({
      kind: "drain",
      responseId: "resp-1",
      generation: 1,
      confirmed: true,
    });

    // Cannot begin a second reply while draining until drain finishes or barge-in clears it.
    expect(replyAudio.begin("result-2")).toBe(false);
    replyAudio.finishDraining(1);
    expect(replyAudio.begin("result-2")).toBe(true);
  });

  it("interrupts both generating and draining audio on speech_started with playedMs metadata", () => {
    const publish = vi.fn(() => 7);
    const clear = vi.fn(() => 480);
    const replyAudio = bindLiveKitReplyAudio({ publish, clear });

    replyAudio.begin("result-1");
    replyAudio.event({
      type: "response.created",
      response: { id: "resp-1", metadata: { t3: "say", t3ResultId: "result-1" } },
    });
    replyAudio.audio(new Int16Array([1, 2]), {
      type: "response.output_audio.delta",
      response_id: "resp-1",
      item_id: "item-1",
      content_index: 2,
    });
    replyAudio.event({
      type: "response.done",
      response: { id: "resp-1", status: "completed" },
    });

    // Barge-in during draining clears output and returns truncation info.
    expect(
      replyAudio.event({ type: "input_audio_buffer.speech_started", item_id: "user-1" }),
    ).toEqual({
      kind: "interrupted",
      responseId: "resp-1",
      itemId: "item-1",
      contentIndex: 2,
      playedMs: 480,
    });
    expect(clear).toHaveBeenCalledTimes(1);
    expect(replyAudio.begin("result-2")).toBe(true);
  });

  it("clears output on failed or audio-less response.done", () => {
    const publish = vi.fn(() => 1);
    const clear = vi.fn(() => 0);
    const replyAudio = bindLiveKitReplyAudio({ publish, clear });

    replyAudio.begin("result-1");
    replyAudio.event({
      type: "response.created",
      response: { id: "resp-1", metadata: { t3: "say", t3ResultId: "result-1" } },
    });
    expect(
      replyAudio.event({
        type: "response.done",
        response: { id: "resp-1", status: "completed" },
      }),
    ).toEqual({ kind: "cleared", responseId: "resp-1" });
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
