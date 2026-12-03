import { View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { expoSwiftUI } from "../../native/expoSwiftUI";
import { NativeThemeHost } from "./NativeThemeHost";
import { useControlTheme } from "./useControlTheme";
import { clampProgress, type ProgressProps } from "./Progress.types";

export function Progress(props: ProgressProps) {
  const value = clampProgress(props.value);
  const reducedMotion = useReducedMotion();
  const { colors } = useControlTheme();
  const swiftUI = expoSwiftUI;
  return (
    <View
      className={props.className}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={
        value === undefined ? undefined : { min: 0, max: 100, now: Math.round(value * 100) }
      }
      accessibilityState={{ busy: value === undefined }}
    >
      {!swiftUI ? (
        <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
          <View
            className="h-full rounded-full bg-primary"
            style={{ width: value === undefined ? "40%" : `${Math.round(value * 100)}%` }}
          />
        </View>
      ) : reducedMotion && value === undefined ? (
        <View className="h-1 rounded-full bg-primary/30" />
      ) : (
        <NativeThemeHost matchContents={{ vertical: true }} style={{ width: "100%" }}>
          <swiftUI.ui.ProgressView
            value={value}
            modifiers={[
              swiftUI.modifiers.progressViewStyle("linear"),
              swiftUI.modifiers.tint(colors["--color-primary"]),
            ]}
          />
        </NativeThemeHost>
      )}
    </View>
  );
}

export type { ProgressProps } from "./Progress.types";
