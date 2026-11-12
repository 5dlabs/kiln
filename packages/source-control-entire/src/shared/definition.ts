import { SourceControlProviderKind } from "@t3tools/contracts";
import {
  defineSourceControl,
  isChangeRequestInProjectRepository,
  isChangeRequestOnProjectHost,
  type ParsedChangeRequestUrl,
  parseGitRemoteHost,
} from "@t3tools/source-control-core/shared/definition";

/** Entire's web host. Git remotes name a regional cluster under `entire.io` instead. */
export const ENTIRE_WEB_HOST = "entire.com";
const ENTIRE_CLUSTER_DOMAIN = "entire.io";
/** Hosts whose trail pages are Entire's: its site, and the older address its tools still print. */
const ENTIRE_WEB_HOSTS = new Set([
  ENTIRE_WEB_HOST,
  `www.${ENTIRE_WEB_HOST}`,
  ENTIRE_CLUSTER_DOMAIN,
]);
export const ENTIRE_WEB_BASE_URL = `https://${ENTIRE_WEB_HOST}`;

const KIND = SourceControlProviderKind.make("entire");

const CHECKOUT_COMMAND = /^entire\s+trail\s+checkout\s+(?:--branch[=\s]+)?(.+)$/i;
/** `et` is a repository Entire hosts, `gh` one it mirrors from GitHub. */
const REPOSITORY_PATH = /^(et|gh)\/([^/]+)\/([^/]+)$/u;
const REPOSITORY_ROUTE = "(et|gh)/([^/]+)";
const CHANGE_ROUTES = [
  // <forge>/<project>/<repo>/trails/<n>
  new RegExp(`^/${REPOSITORY_ROUTE}/(?!-/)([^/]+)/trails/(\\d+)(?:/|$)`, "u"),
  // <forge>/<project>/<repo>/-/trails/<P>/changes/<n>
  new RegExp(`^/${REPOSITORY_ROUTE}/(?!-/)([^/]+)/-/trails/[^/]+/changes/(\\d+)(?:/|$)`, "u"),
  // <forge>/<project>/-/trails/<P>/changes/<repo>/<n>
  new RegExp(`^/${REPOSITORY_ROUTE}/-/trails/[^/]+/changes/([^/]+)/(\\d+)(?:/|$)`, "u"),
];

export interface EntireRepository {
  readonly forge: string;
  readonly project: string;
  readonly name: string;
  /** `<forge>/<project>/<name>`, which is what the `entire` CLI takes as `--repo`. */
  readonly path: string;
}

/** A repository as a git remote names it, on one of the clusters it is placed on. */
export interface EntireRemoteRepository extends EntireRepository {
  /** The cluster's host, such as `aws-us-east-2.entire.io`. */
  readonly cluster: string;
}

/** Reads `<forge>/<project>/<name>`, with or without the leading slash the CLI prints. */
export function parseEntireRepositoryPath(path: string): EntireRepository | null {
  const match = REPOSITORY_PATH.exec(
    path
      .trim()
      .replace(/^\/+|\/+$/gu, "")
      .replace(/\.git$/u, ""),
  );
  const [, forge, project, name] = match ?? [];
  return forge && project && name
    ? { forge, project, name, path: `${forge}/${project}/${name}` }
    : null;
}

function isEntireCluster(hostname: string): boolean {
  return hostname.endsWith(`.${ENTIRE_CLUSTER_DOMAIN}`);
}

/** The repository an `entire://<cluster>/<forge>/<project>/<name>` remote names. */
export function parseEntireRemote(remoteUrl: string): EntireRemoteRepository | null {
  const remote = parseGitRemoteHost(remoteUrl);
  if (remote === null || !isEntireCluster(remote.hostname)) return null;
  try {
    const repository = parseEntireRepositoryPath(new URL(remote.remoteUrl).pathname);
    return repository === null ? null : { ...repository, cluster: remote.hostname };
  } catch {
    return null;
  }
}

/**
 * A change is one repository's branch on a trail, and is what T3 reads as a change request. A
 * project trail's own page names no repository, so it is not one.
 */
export function parseChangeRequestUrl(url: URL): ParsedChangeRequestUrl | null {
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!ENTIRE_WEB_HOSTS.has(hostname)) return null;
  for (const route of CHANGE_ROUTES) {
    const [, forge, project, name, rawNumber] = route.exec(url.pathname) ?? [];
    const number = Number(rawNumber);
    if (!forge || !project || !name || !Number.isSafeInteger(number) || number <= 0) continue;
    const repository = `${forge}/${project}/${name}`;
    return {
      host: ENTIRE_WEB_HOST,
      repository: repository.toLowerCase(),
      number,
      repositoryUrl: `${ENTIRE_WEB_BASE_URL}/${repository}`,
    };
  }
  return null;
}

/**
 * A repository can be placed on several regional clusters, each with its own remote host. Keying
 * it under the web host keeps one identity across them, and matches the host its trail URLs name.
 */
function repositoryKeyFromRemote(key: string): string | null {
  const [host = "", ...path] = key.split("/");
  return isEntireCluster(host) && parseEntireRepositoryPath(path.join("/")) !== null
    ? `${ENTIRE_WEB_HOST}/${path.join("/")}`
    : null;
}

export const definition = defineSourceControl({
  kind: KIND,
  label: "Entire",
  pickerLabel: "Entire",
  icon: null,
  searchKeywords: ["entire", "trail", "trails"],
  changeRequest: {
    shortLabel: "trail",
    shortLabelWithArticle: "a trail",
    singular: "trail",
    plural: "trails",
  },
  repositoryPathHint: "project/repo",
  publicHost: ENTIRE_WEB_HOST,
  publishDescription: ENTIRE_WEB_HOST,
  publishHost: () => ENTIRE_WEB_HOST,
  // A repository belongs to a project, which the account's name does not say.
  newRepositoryOwner: () => null,
  defaultCloneTransport: "https",
  changeRequestUrl: ({ repository, number }) =>
    parseEntireRepositoryPath(repository) === null
      ? null
      : `${ENTIRE_WEB_BASE_URL}/${repository}/trails/${number}`,
  parseChangeRequestUrl,
  changeRequestUrlFromReferenceAutolink: () => null,
  changeRequestActions: new Set(["merge", "ready", "draft", "close", "reopen"] as const),
  checkoutCommand: ({ headBranch }) => `entire trail checkout --branch ${headBranch}`,
  changeRequestCloseCommand: /\bentire\s+trail\s+merge\b/u,
  authorProfileUrl: () => null,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: (input) => CHECKOUT_COMMAND.exec(input)?.[1]?.trim() ?? null,
  isChangeRequestReference: (url) => {
    try {
      return parseChangeRequestUrl(new URL(url)) !== null;
    } catch {
      return false;
    }
  },
  checkoutChangeRequestHost: () => ENTIRE_WEB_HOST,
  recognizeRemote: ({ hostname }) =>
    isEntireCluster(hostname) ? { kind: KIND, name: "Entire", baseUrl: ENTIRE_WEB_BASE_URL } : null,
  changeRequestHost: () => ENTIRE_WEB_HOST,
  repositoryKeyFromRemote,
  canonicalRepositoryKey: (key) =>
    repositoryKeyFromRemote(key) ?? (key.startsWith(`${ENTIRE_WEB_HOST}/`) ? key : null),
  isChangeRequestInRepository: (identity, link) =>
    isChangeRequestInProjectRepository(ENTIRE_WEB_HOST, identity, link),
  canReadChangeRequestOnHost: (identity, link) =>
    isChangeRequestOnProjectHost(ENTIRE_WEB_HOST, identity, link),
});
