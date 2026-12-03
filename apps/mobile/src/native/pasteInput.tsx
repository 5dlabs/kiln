import type { ComponentType } from "react";
import type { TextInputWrapperViewProps } from "expo-paste-input";
import { View } from "react-native";

import { hasExpoNativeModule } from "./optionalNative";

function loadPasteInputWrapper(): ComponentType<TextInputWrapperViewProps> | null {
  if (!hasExpoNativeModule("ExpoPasteInput")) return null;
  try {
    const mod = require("expo-paste-input") as {
      readonly TextInputWrapper?: ComponentType<TextInputWrapperViewProps>;
    };
    return mod.TextInputWrapper ?? null;
  } catch {
    return null;
  }
}

const NativeTextInputWrapper = loadPasteInputWrapper();

export function TextInputWrapper(props: TextInputWrapperViewProps) {
  if (NativeTextInputWrapper) {
    return <NativeTextInputWrapper {...props} />;
  }
  const { onPaste: _onPaste, children, ...viewProps } = props;
  return <View {...viewProps}>{children}</View>;
}
