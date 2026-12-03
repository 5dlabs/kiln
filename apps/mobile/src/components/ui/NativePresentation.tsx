import { requireNativeView } from "expo";
import type { ComponentType, ReactElement } from "react";
import { View, type ViewProps } from "react-native";

import { hasExpoNativeView } from "../../native/optionalNative";

export interface PresentationSourceProps extends ViewProps {
  readonly children: ReactElement;
  readonly identifier: string;
}

const NativeSource: ComponentType<PresentationSourceProps> | null = hasExpoNativeView(
  "T3NativeControls",
)
  ? requireNativeView("T3NativeControls", "PresentationSource")
  : null;

export function PresentationSource(props: PresentationSourceProps) {
  if (!NativeSource) {
    const { identifier: _identifier, ...viewProps } = props;
    return <View {...viewProps} collapsableChildren={false} />;
  }
  return <NativeSource {...props} collapsableChildren={false} />;
}
