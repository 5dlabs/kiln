/**
 * The Entire driver: repository operations and a branch's trail through the `entire` CLI, signed
 * in with its own login. Reviewing and merging trails in T3 is not built yet.
 *
 * @module source-control-entire/server/driver
 */
import { defineSourceControlDriver } from "@t3tools/source-control-core/server/driver";
import * as Effect from "effect/Effect";

import { definition } from "../shared/definition.ts";

import * as EntireSourceControlProvider from "./EntireSourceControlProvider.ts";

export const driver = defineSourceControlDriver({
  kind: definition.kind,
  definition,
  make: Effect.map(EntireSourceControlProvider.make, (sourceControl) => ({
    sourceControl,
    discovery: EntireSourceControlProvider.discovery,
    pullRequests: null,
  })),
});
