/**
 * The Entire driver. Trails are read and reviewed through Entire's HTTP API, signed in with the
 * `entire` CLI's session; the CLI itself creates trails and repositories and checks changes out.
 *
 * @module source-control-entire/server/driver
 */
import {
  defineSourceControlDriver,
  withOwnServices,
} from "@t3tools/source-control-core/server/driver";
import * as Effect from "effect/Effect";

import { definition } from "../shared/definition.ts";

import * as EntireApi from "./EntireApi.ts";
import * as EntirePullRequestProvider from "./EntirePullRequestProvider.ts";
import * as EntireSourceControlProvider from "./EntireSourceControlProvider.ts";

const makeInstance = Effect.all({
  sourceControl: EntireSourceControlProvider.make,
  discovery: Effect.succeed(EntireSourceControlProvider.discovery),
  pullRequests: EntirePullRequestProvider.make,
});

export const driver = defineSourceControlDriver({
  kind: definition.kind,
  definition,
  make: withOwnServices(makeInstance, EntireApi.layer),
});
