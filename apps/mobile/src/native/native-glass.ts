import { Platform } from "react-native";

import { supportsNativeLiquidGlass } from "../lib/native-glass-capability";
import { isGlassEffectAPIAvailable } from "./glassEffect";

export const NATIVE_LIQUID_GLASS_SUPPORTED = supportsNativeLiquidGlass(
  Platform.OS,
  isGlassEffectAPIAvailable(),
);
