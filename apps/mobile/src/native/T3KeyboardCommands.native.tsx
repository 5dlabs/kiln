import { requireNativeView } from "expo";
import type { PropsWithChildren } from "react";
import { View, type NativeSyntheticEvent, type ViewProps } from "react-native";

import type { HardwareKeyboardCommand } from "../features/keyboard/hardwareKeyboardCommands";
import { hasExpoNativeView } from "./optionalNative";

interface NativeKeyboardCommandsProps extends ViewProps {
  readonly enabledCommands: ReadonlyArray<HardwareKeyboardCommand>;
  readonly onCommand: (
    event: NativeSyntheticEvent<{ readonly command: HardwareKeyboardCommand }>,
  ) => void;
}

const NativeKeyboardCommands = hasExpoNativeView("T3KeyboardCommands")
  ? requireNativeView<NativeKeyboardCommandsProps>("T3KeyboardCommands")
  : null;

export function T3KeyboardCommands(
  props: PropsWithChildren<{
    readonly enabledCommands: ReadonlyArray<HardwareKeyboardCommand>;
    readonly onCommand: (command: HardwareKeyboardCommand) => void;
  }>,
) {
  if (!NativeKeyboardCommands) {
    return <View style={{ flex: 1 }}>{props.children}</View>;
  }
  return (
    <NativeKeyboardCommands
      onCommand={(event) => props.onCommand(event.nativeEvent.command)}
      enabledCommands={props.enabledCommands}
      style={{ flex: 1 }}
    >
      {props.children}
    </NativeKeyboardCommands>
  );
}
