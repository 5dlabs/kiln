import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { HttpClient, HttpClientResponse } from "effect/http";

import { makeManualTarget } from "./ComputerSpaceTargetResolver.ts";
import * as CuaSpaceClient from "./CuaSpaceClient.ts";
import {
  decodeMessage,
  decodeString,
  encodeMessage,
  frameGrpcWeb,
  parseGrpcWebBody,
} from "./grpcWeb.ts";

const TOKEN = "space-token-must-stay-server-side";
const space = Option.getOrThrow(
  makeManualTarget({ url: "https://space.test", token: Redacted.make(TOKEN) }),
);

const trailer = (status: number) => {
  const text = new TextEncoder().encode(`grpc-status:${status}\r\ngrpc-message:nope\r\n`);
  const frame = frameGrpcWeb(text);
  frame[0] = 0x80;
  return frame;
};

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
};

const respond = (body: Uint8Array, init: ResponseInit = {}) => {
  const seen: Array<{ url: string; headers: Record<string, string>; body: Uint8Array }> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        url: request.url,
        headers: { ...request.headers },
        body: request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array(),
      });
      return HttpClientResponse.fromWeb(
        request,
        new Response(body as Uint8Array<ArrayBuffer>, { status: 200, ...init }),
      );
    }),
  );
  return { client, seen };
};

describe("grpc-web", () => {
  it("round-trips protobuf fields, including multi-byte varints and nested messages", () => {
    const bytes = encodeMessage([
      { field: 1, bytes: "Virtual-1" },
      { field: 3, varint: 300 },
      { field: 13, varint: 2 ** 40 },
    ]);
    const decoded = decodeMessage(bytes);
    expect(decodeString(decoded, 1)).toBe("Virtual-1");
    expect(decoded.varints.get(3)).toBe(300);
    expect(decoded.varints.get(13)).toBe(2 ** 40);
  });

  it("splits the data frame from the trailer frame", () => {
    const parsed = parseGrpcWebBody(
      concat(frameGrpcWeb(encodeMessage([{ field: 1, bytes: "x" }])), trailer(0)),
    );
    expect(decodeString(decodeMessage(parsed.message!), 1)).toBe("x");
    expect(parsed.trailers.get("grpc-status")).toBe("0");
  });

  it("rejects truncated frames", () => {
    expect(() => parseGrpcWebBody(Uint8Array.of(0, 0, 0, 0, 9, 1))).toThrow();
  });
});

describe("CuaSpaceClient", () => {
  it("encodes OpenMedia for H.264 on the configured display with the requested policy", () => {
    const interactive = decodeMessage(
      CuaSpaceClient.encodeOpenMediaRequest("Virtual-1", {
        interactive: true,
        maxFps: 30,
        maxDimension: 0,
      }),
    );
    expect(decodeString(decodeMessage(interactive.bytes.get(1)!), 1)).toBe("Virtual-1");
    expect(interactive.varints.get(2)).toBe(1);
    expect(interactive.varints.get(3)).toBe(30);
    expect(interactive.varints.has(4)).toBe(false);
    expect(interactive.varints.get(6)).toBe(3);
    const viewOnly = decodeMessage(
      CuaSpaceClient.encodeOpenMediaRequest("Virtual-1", {
        interactive: false,
        maxFps: 10,
        maxDimension: 960,
      }),
    );
    expect(viewOnly.varints.get(4)).toBe(960);
    expect(viewOnly.varints.get(6)).toBe(1);
  });

  it.effect("opens a media session with the bearer token and returns the socket url", () =>
    Effect.gen(function* () {
      const { client, seen } = respond(
        concat(
          frameGrpcWeb(
            encodeMessage([
              { field: 1, bytes: "media-1" },
              { field: 2, bytes: "v1.ticket" },
              { field: 4, bytes: "/media?ticket=v1.ticket" },
              { field: 13, varint: 2 },
            ]),
          ),
          trailer(0),
        ),
      );
      const session = yield* CuaSpaceClient.openMedia(space, {
        interactive: true,
        maxFps: 30,
        maxDimension: 0,
      }).pipe(Effect.provideService(HttpClient.HttpClient, client));
      expect(session).toEqual({
        sessionId: "media-1",
        mediaUrl: "wss://space.test/media?ticket=v1.ticket",
      });
      expect(seen[0]?.url).toBe("https://space.test/cua.env.v1.StreamService/OpenMedia");
      expect(seen[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(seen[0]?.headers["content-type"]).toBe("application/grpc-web+proto");
    }),
  );

  it.effect(
    "maps gRPC unauthenticated, in headers or trailers, to an error without upstream text",
    () =>
      Effect.gen(function* () {
        for (const { body, init } of [
          { body: new Uint8Array(), init: { headers: { "grpc-status": "16" } } },
          { body: trailer(16), init: {} },
        ]) {
          const { client } = respond(body, init);
          const error = yield* CuaSpaceClient.checkHealth(space).pipe(
            Effect.provideService(HttpClient.HttpClient, client),
            Effect.flip,
          );
          expect(error.reason).toBe("unauthorized");
          expect(JSON.stringify(error)).not.toContain(TOKEN);
          expect(String(error)).not.toContain(TOKEN);
        }
      }),
  );

  it.effect("sends CloseMedia for the session id", () =>
    Effect.gen(function* () {
      const { client, seen } = respond(trailer(0));
      yield* CuaSpaceClient.closeMedia(space, "media-1").pipe(
        Effect.provideService(HttpClient.HttpClient, client),
      );
      expect(seen[0]?.url).toBe("https://space.test/cua.env.v1.StreamService/CloseMedia");
      const body = parseGrpcWebBody(seen[0]!.body).message!;
      expect(decodeString(decodeMessage(body), 1)).toBe("media-1");
    }),
  );
});
