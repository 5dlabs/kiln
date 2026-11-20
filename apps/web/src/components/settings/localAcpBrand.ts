export type LocalAcpBrand = "hermes" | "openclaw";

/** Identify installed local commands, not editable display names or registry metadata. */
export function localAcpBrand(commandPath: unknown): LocalAcpBrand | undefined {
  if (typeof commandPath !== "string") return undefined;
  const executable = commandPath
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.(exe|cmd)$/, "");
  if (executable === "hermes" || executable === "hermes-acp") return "hermes";
  if (executable === "openclaw") return "openclaw";
  return undefined;
}

function configuredBrand(row: {
  driver: string;
  explicitInstance?: { config?: unknown } | undefined;
}): LocalAcpBrand | undefined {
  const config = row.explicitInstance?.config;
  if (row.driver !== "acpRegistry" || typeof config !== "object" || config === null)
    return undefined;
  if (!("source" in config) || config.source !== "local" || !("commandPath" in config))
    return undefined;
  return localAcpBrand(config.commandPath);
}

/** Reorder existing instances only. Never create, enable, or authenticate a provider. */
export function orderLocalAcpRows<
  T extends { driver: string; explicitInstance?: { config?: unknown } | undefined },
>(rows: readonly T[]): T[] {
  if (!rows.some((row) => row.driver === "cursor")) return [...rows];
  const featured = rows.filter((row) => configuredBrand(row) !== undefined);
  const remaining = rows.filter((row) => configuredBrand(row) === undefined);
  const index = remaining.findLastIndex((row) => row.driver === "cursor");
  featured.sort(
    (a, b) => Number(configuredBrand(a) === "openclaw") - Number(configuredBrand(b) === "openclaw"),
  );
  remaining.splice(index + 1, 0, ...featured);
  return remaining;
}
