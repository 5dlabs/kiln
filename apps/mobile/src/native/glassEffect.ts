import type { ComponentType } from "react";
import { View, type ViewProps } from "react-native";
import type { GlassContainerProps, GlassViewProps } from "expo-glass-effect";

import { hasExpoNativeModule } from "./optionalNative";

interface ExpoGlassEffectModule {
  readonly GlassView: ComponentType<GlassViewProps>;
  readonly GlassContainer: ComponentType<GlassContainerProps>;
  readonly isGlassEffectAPIAvailable: () => boolean;
}

function loadExpoGlassEffect(): ExpoGlassEffectModule | null {
  if (!hasExpoNativeModule("ExpoGlassEffect")) return null;
  try {
    return require("expo-glass-effect") as ExpoGlassEffectModule;
  } catch {
    return null;
  }
}

const nativeGlass = loadExpoGlassEffect();

export const GlassView: ComponentType<GlassViewProps> =
  nativeGlass?.GlassView ?? (View as unknown as ComponentType<GlassViewProps>);

export const GlassContainer: ComponentType<GlassContainerProps> =
  nativeGlass?.GlassContainer ?? (View as unknown as ComponentType<GlassContainerProps>);

export function isGlassEffectAPIAvailable(): boolean {
  if (!nativeGlass) return false;
  try {
    return nativeGlass.isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
}

export type OptionalGlassViewProps = ViewProps;
