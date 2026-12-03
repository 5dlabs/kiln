import { requireNativeView } from "expo";
import { StyleSheet, type ViewProps } from "react-native";

import { hasExpoNativeView } from "../../native/optionalNative";
import type { FrostedCutoutProps } from "./FrostedCutout.types";

const NativeFrostedCutout = hasExpoNativeView("T3NativeControls")
  ? requireNativeView<ViewProps & FrostedCutoutProps>("T3NativeControls", "FrostedCutout")
  : null;

export function FrostedCutout(props: FrostedCutoutProps) {
  if (!NativeFrostedCutout) return null;
  return <NativeFrostedCutout {...props} pointerEvents="none" style={StyleSheet.absoluteFill} />;
}
