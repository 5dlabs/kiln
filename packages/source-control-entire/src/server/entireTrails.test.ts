import { describe, expect, it } from "vite-plus/test";

import { parseEntireRepositoryPath } from "../shared/definition.ts";

import {
  entireAccount,
  entireChangeReference,
  entireCloneUrl,
  selectEntireChange,
  toEntireChangeRequest,
  type EntireTrail,
} from "./entireTrails.ts";

const repository = parseEntireRepositoryPath("et/acme/web")!;

const trail: EntireTrail = {
  title: "Ship the importer",
  changes: [
    { repository: "api", branch: "importer", base: "main", number: 3, status: "open" },
    {
      repository: "web",
      branch: "importer",
      base: "main",
      number: 7,
      title: "Importer UI",
      status: "draft",
      updatedAt: "2026-11-11T22:54:11Z",
      current: true,
      mergeability: { head_sha: "abc123" },
    },
    { repository: "web", branch: "old", number: 3, status: "merged" },
  ],
};

describe("entireAccount", () => {
  it("names the signed-in account and tells signed out from unreadable", () => {
    expect(entireAccount('{"logged_in":true,"user":"github:octo","display_name":"Octo"}')).toBe(
      "Octo",
    );
    expect(entireAccount('{"logged_in":true,"user":"github:octo"}')).toBe("github:octo");
    expect(entireAccount('{"logged_in":false}')).toBeNull();
    expect(entireAccount("Not logged in")).toBeUndefined();
  });
});

describe("entireChangeReference", () => {
  it("reads a number, a selector, a URL, or a branch", () => {
    expect(entireChangeReference("7")).toMatchObject({ number: 7, branch: null });
    expect(entireChangeReference("web/7")).toMatchObject({ number: 7, branch: null });
    expect(entireChangeReference("https://entire.io/et/Acme/Web/trails/7")).toEqual({
      repository: "et/acme/web",
      number: 7,
      branch: null,
    });
    expect(entireChangeReference("feature/importer")).toMatchObject({
      number: null,
      branch: "feature/importer",
    });
    expect(entireChangeReference("https://github.com/acme/web/pull/7")).toEqual({
      repository: null,
      number: null,
      branch: null,
    });
  });
});

describe("selectEntireChange", () => {
  it("picks the change in this repository, not another repository's with the same number", () => {
    expect(selectEntireChange(trail, repository, { number: 3 })?.branch).toBe("old");
    expect(selectEntireChange(trail, repository, { branch: "importer" })?.number).toBe(7);
    expect(selectEntireChange(trail, repository, { number: 99 })).toBeNull();
    expect(selectEntireChange({ changes: null }, repository, { number: 3 })).toBeNull();
  });
});

describe("toEntireChangeRequest", () => {
  it("reads a draft change as an open draft under the repository's trail URL", () => {
    const change = selectEntireChange(trail, repository, { number: 7 })!;
    expect(toEntireChangeRequest({ change, trail, repository, fallbackBase: null })).toMatchObject({
      provider: "entire",
      number: 7,
      title: "Importer UI",
      url: "https://entire.io/et/acme/web/trails/7",
      baseRefName: "main",
      headRefName: "importer",
      headSha: "abc123",
      state: "open",
      isDraft: true,
    });
  });

  it("falls back to the trail's title and the given base, and gives up without a base", () => {
    const change = selectEntireChange(trail, repository, { number: 3 })!;
    expect(
      toEntireChangeRequest({ change, trail, repository, fallbackBase: "develop" }),
    ).toMatchObject({ title: "Ship the importer", baseRefName: "develop", state: "merged" });
    expect(toEntireChangeRequest({ change, trail, repository, fallbackBase: null })).toBeNull();
  });
});

describe("entireCloneUrl", () => {
  it("prefers the primary cluster", () => {
    expect(
      entireCloneUrl({
        placements: [
          { cloneUrl: "entire://aws-eu-central-1.entire.io/et/acme/web", role: "replica" },
          { cloneUrl: "entire://aws-us-east-2.entire.io/et/acme/web", role: "primary" },
        ],
      }),
    ).toBe("entire://aws-us-east-2.entire.io/et/acme/web");
    expect(entireCloneUrl({ placements: null })).toBeNull();
  });
});
