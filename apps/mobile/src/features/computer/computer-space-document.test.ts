import { describe, expect, it } from "vite-plus/test";

import {
  computerSpaceBaseUrl,
  computerSpaceDocument,
  parseComputerSpaceWebViewMessage,
  withComputerSpaceQueryParams,
} from "./computer-space-document";

describe("computer-space-document", () => {
  it("selects a secure synthetic origin on Android for WebCodecs and file:/// on iOS", () => {
    expect(computerSpaceBaseUrl("android", "http://192.168.1.10:3773/api/computer-space")).toBe(
      "https://localhost/",
    );
    expect(computerSpaceBaseUrl("ios", "http://192.168.1.10:3773/api/computer-space")).toBe(
      "file:///",
    );
  });

  it("appends query parameters cleanly whether or not a query string exists", () => {
    expect(withComputerSpaceQueryParams("https://host/api/status", { wsTicket: "abc" })).toBe(
      "https://host/api/status?wsTicket=abc",
    );
    expect(
      withComputerSpaceQueryParams("https://host/api/status?maxFps=30", { wsTicket: "abc" }),
    ).toBe("https://host/api/status?maxFps=30&wsTicket=abc");
    expect(withComputerSpaceQueryParams("https://host/api/status", {})).toBe(
      "https://host/api/status",
    );
  });

  it("parses status, metadata, unauthorized, and retry messages while rejecting malformed input", () => {
    expect(parseComputerSpaceWebViewMessage(JSON.stringify({ type: "unauthorized" }))).toEqual({
      type: "unauthorized",
    });
    expect(
      parseComputerSpaceWebViewMessage(
        JSON.stringify({ type: "status", phase: "live", detail: "ok" }),
      ),
    ).toEqual({ type: "status", phase: "live", detail: "ok" });
    expect(
      parseComputerSpaceWebViewMessage(
        JSON.stringify({
          type: "metadata",
          label: "omarchy-space-01",
          width: 1280.4,
          height: 800,
          interactive: true,
        }),
      ),
    ).toEqual({
      type: "metadata",
      label: "omarchy-space-01",
      width: 1280,
      height: 800,
      interactive: true,
    });
    expect(parseComputerSpaceWebViewMessage("{bad json")).toBeNull();
    expect(
      parseComputerSpaceWebViewMessage(JSON.stringify({ type: "status", phase: "bogus" })),
    ).toBeNull();
  });

  it("embeds a full-bleed viewport-fit=cover document and escapes script tags in configuration", () => {
    const html = computerSpaceDocument(JSON.stringify({ label: "</script><img src=x>" }));
    expect(html).toContain("viewport-fit=cover");
    expect(html).toContain("object-fit: contain");
    expect(html).toContain("\\u003c/script>");
    expect(html).toContain("window.T3ComputerSpace.start(");
  });
});
