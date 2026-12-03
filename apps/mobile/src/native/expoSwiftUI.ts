import type * as SwiftUI from "@expo/ui/swift-ui";
import type * as SwiftUIModifiers from "@expo/ui/swift-ui/modifiers";

import { hasExpoNativeModule } from "./optionalNative";

export interface ExpoSwiftUIModules {
  readonly ui: typeof SwiftUI;
  readonly modifiers: typeof SwiftUIModifiers;
}

function loadExpoSwiftUI(): ExpoSwiftUIModules | null {
  if (!hasExpoNativeModule("ExpoUI")) return null;
  try {
    const ui = require("@expo/ui/swift-ui") as typeof SwiftUI;
    const modifiers = require("@expo/ui/swift-ui/modifiers") as typeof SwiftUIModifiers;
    return { ui, modifiers };
  } catch {
    return null;
  }
}

export const expoSwiftUI = loadExpoSwiftUI();
