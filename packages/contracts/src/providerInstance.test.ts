import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ProviderDriverKind,
  ProviderInstanceEnvironmentVariable,
  isProviderInstanceHidden,
} from "./providerInstance.ts";

const decodeEnvironmentVariable = Schema.decodeUnknownSync(ProviderInstanceEnvironmentVariable);

describe("ProviderInstanceEnvironmentVariable", () => {
  it("treats a stored reference as sensitive even when the flag is missing or false", () => {
    const secret = { provider: "onepassword", reference: "op://Private/item/field" };
    expect(decodeEnvironmentVariable({ name: "API_KEY", secret })).toMatchObject({
      value: secret,
      sensitive: true,
    });
    expect(decodeEnvironmentVariable({ name: "API_KEY", sensitive: false, secret }).sensitive).toBe(
      true,
    );
  });
});

describe("isProviderInstanceHidden", () => {
  const codex = ProviderDriverKind.make("codex");

  it("recognizes top-level hidden or legacy config.hidden markers", () => {
    expect(isProviderInstanceHidden(undefined)).toBe(false);
    expect(isProviderInstanceHidden({ driver: codex })).toBe(false);
    expect(isProviderInstanceHidden({ driver: codex, enabled: false })).toBe(false);
    expect(isProviderInstanceHidden({ driver: codex, enabled: false, hidden: true })).toBe(true);
    expect(
      isProviderInstanceHidden({
        driver: codex,
        enabled: false,
        config: { enabled: false, hidden: true },
      }),
    ).toBe(true);
  });
});
