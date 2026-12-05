import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { resolveNamedTalkPairScopes } from "./pair.ts";

it("narrows the default pair scopes for Named Talk links and refuses broader explicit scopes", () => {
  expect(resolveNamedTalkPairScopes(AuthStandardClientScopes)).toEqual([
    AuthOrchestrationReadScope,
    AuthOrchestrationOperateScope,
  ]);
  expect(
    resolveNamedTalkPairScopes([AuthOrchestrationOperateScope, AuthOrchestrationReadScope]),
  ).toEqual([AuthOrchestrationOperateScope, AuthOrchestrationReadScope]);
  expect(
    resolveNamedTalkPairScopes([AuthOrchestrationReadScope, AuthSettingsWriteScope]),
  ).toBeNull();
  expect(resolveNamedTalkPairScopes([AuthOrchestrationReadScope])).toBeNull();
});
