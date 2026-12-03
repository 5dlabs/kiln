import type { Host as SwiftUIHost } from "@expo/ui/swift-ui";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { expoSwiftUI } from "../../native/expoSwiftUI";
import { useControlTheme } from "./useControlTheme";

export function NativeThemeHost(
  props: Omit<ComponentProps<typeof SwiftUIHost>, "colorScheme" | "seedColor">,
) {
  const { colors, colorScheme } = useControlTheme();
  if (!expoSwiftUI) {
    return <View style={props.style}>{props.children}</View>;
  }
  const Host = expoSwiftUI.ui.Host;
  return <Host {...props} colorScheme={colorScheme} seedColor={colors["--color-primary"]} />;
}
