import type { T3Highlights } from "@t3tools/mobile-highlights-native";
import { NitroModules } from "react-native-nitro-modules";

export function loadNativeHighlights(): T3Highlights | undefined {
  try {
    return NitroModules.hasHybridObject("T3Highlights")
      ? NitroModules.createHybridObject<T3Highlights>("T3Highlights")
      : undefined;
  } catch {
    return undefined;
  }
}
