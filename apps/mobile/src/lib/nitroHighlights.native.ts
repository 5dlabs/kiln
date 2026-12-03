import type { T3Highlights } from "@t3tools/mobile-highlights-native";
import { TurboModuleRegistry } from "react-native";

export function loadNativeHighlights(): T3Highlights | undefined {
  if (
    typeof TurboModuleRegistry?.get === "function" &&
    TurboModuleRegistry.get("NitroModules") == null
  ) {
    return undefined;
  }
  try {
    const { NitroModules } =
      require("react-native-nitro-modules") as typeof import("react-native-nitro-modules");
    return NitroModules.hasHybridObject("T3Highlights")
      ? NitroModules.createHybridObject<T3Highlights>("T3Highlights")
      : undefined;
  } catch {
    return undefined;
  }
}
