import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

const handoffFields = {
  branch: Schema.String,
  commit: Schema.String,
  updatedAt: IsoDateTime,
};

export const ThreadEntireTrailHandoff = Schema.Union([
  Schema.Struct({ ...handoffFields, status: Schema.Literal("requested") }),
  Schema.Struct({ ...handoffFields, status: Schema.Literal("started") }),
  Schema.Struct({
    ...handoffFields,
    status: Schema.Literal("verified"),
    trailId: Schema.String,
    trailNumber: Schema.Number,
  }),
  Schema.Struct({
    ...handoffFields,
    status: Schema.Literal("failed"),
    reason: Schema.String,
  }),
]);
export type ThreadEntireTrailHandoff = typeof ThreadEntireTrailHandoff.Type;
