import { fileURLToPath } from "node:url";
import { mergeConfig } from "vite-plus";
import base from "./vite.config.ts";
export default mergeConfig(base, {
  resolve: { alias: {
    "@t3tools/provider-acp/server/adapter": fileURLToPath(new URL("../../packages/provider-acp/src/server/adapter.ts", import.meta.url)),
  }},
});
