import { recognizeRemoteWith } from "@t3tools/source-control-core/shared/definition";
import { describe, expect, it } from "vite-plus/test";

import { definition, parseEntireRemote, parseEntireRepositoryPath } from "./definition.ts";

const parse = (url: string) => definition.parseChangeRequestUrl(new URL(url));

describe("Entire remotes", () => {
  it("reads the repository a cluster remote names", () => {
    expect(parseEntireRemote("entire://aws-us-east-2.entire.io/et/Acme/Web")).toEqual({
      forge: "et",
      project: "Acme",
      name: "Web",
      path: "et/Acme/Web",
      cluster: "aws-us-east-2.entire.io",
    });
    expect(
      parseEntireRemote("entire://aws-eu-central-1.entire.io/gh/octocat/hello.git")?.path,
    ).toBe("gh/octocat/hello");
    for (const remote of [
      "entire://aws-us-east-2.entire.io/acme/web",
      "entire://entire.io.evil.test/et/acme/web",
      "https://github.com/et/acme/web.git",
      "/et/acme/web",
    ]) {
      expect(parseEntireRemote(remote), remote).toBeNull();
    }
  });

  it("claims cluster remotes and keys every cluster's copy under the web host", () => {
    expect(
      recognizeRemoteWith(definition, "entire://aws-us-east-2.entire.io/et/acme/web")?.kind,
    ).toBe("entire");
    expect(recognizeRemoteWith(definition, "https://github.com/acme/web.git")).toBeNull();
    for (const cluster of ["aws-us-east-2", "aws-eu-central-1"]) {
      expect(definition.repositoryKeyFromRemote(`${cluster}.entire.io/et/acme/web`)).toBe(
        "entire.com/et/acme/web",
      );
    }
    expect(definition.repositoryKeyFromRemote("github.com/et/acme/web")).toBeNull();
    expect(definition.repositoryKeyFromRemote("auth.entire.io/acme/web")).toBeNull();
  });

  it("reads the repository paths the CLI prints and takes", () => {
    expect(parseEntireRepositoryPath("/et/acme/web")?.path).toBe("et/acme/web");
    expect(parseEntireRepositoryPath("acme/web")).toBeNull();
    expect(parseEntireRepositoryPath("et/acme/web/extra")).toBeNull();
  });
});

describe("Entire trail URLs", () => {
  it("reads every spelling of a change as the same change request", () => {
    for (const url of [
      "https://entire.com/et/Acme/Web/trails/7",
      "https://www.entire.com/et/Acme/Web/trails/7/files?w=1#diff",
      "https://entire.io/et/Acme/Web/trails/7",
      "https://entire.com/et/Acme/Web/-/trails/12/changes/7",
      "https://entire.com/et/Acme/-/trails/12/changes/Web/7",
    ]) {
      expect(parse(url), url).toEqual({
        host: "entire.com",
        repository: "et/acme/web",
        number: 7,
        repositoryUrl: "https://entire.com/et/Acme/Web",
      });
      expect(definition.isChangeRequestReference(url), url).toBe(true);
    }
  });

  it("leaves project trails, other routes, and other hosts alone", () => {
    for (const url of [
      "https://entire.com/et/acme/-/trails/12",
      "https://entire.com/et/acme/web",
      "https://entire.com/et/acme/web/trails/0",
      "https://entire.com/xx/acme/web/trails/7",
      "https://docs.entire.com/et/acme/web/trails/7",
      "https://entire.com.evil.test/et/acme/web/trails/7",
      "https://github.com/et/acme/web/trails/7",
    ]) {
      expect(parse(url), url).toBeNull();
    }
  });

  it("builds the URL its own parser reads back", () => {
    const url = definition.changeRequestUrl({
      host: "entire.com",
      repository: "et/acme/web",
      number: 7,
    });
    expect(url).toBe("https://entire.com/et/acme/web/trails/7");
    expect(parse(url!)?.number).toBe(7);
    expect(
      definition.changeRequestUrl({ host: "entire.com", repository: "acme/web", number: 7 }),
    ).toBeNull();
  });
});
