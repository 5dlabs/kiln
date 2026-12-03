import {
  KeyboardAwareLegendList as NativeKeyboardAwareLegendList,
  useKeyboardScrollToEnd as nativeUseKeyboardScrollToEnd,
} from "@legendapp/list/keyboard";
import { LegendList, type LegendListProps, type LegendListRef } from "@legendapp/list/react-native";
import type { ComponentProps, RefObject } from "react";

import { HAS_KEYBOARD_CONTROLLER } from "./keyboardController";

function FallbackKeyboardAwareLegendList<ItemT>(
  props: ComponentProps<typeof NativeKeyboardAwareLegendList<ItemT>>,
) {
  const {
    applyWorkaroundForContentInsetHitTestBug: _workaround,
    anchoredEndSpace: _anchoredEndSpace,
    contentInsetEndAdjustment: _contentInsetEndAdjustment,
    keyboardOffset: _keyboardOffset,
    freeze: _freeze,
    ...rest
  } = props as Record<string, unknown>;
  // oxlint-disable-next-line t3code/require-registered-list-scroll -- Expo Go fallback wrapper forwards caller scroll props when KeyboardController is absent
  return <LegendList {...(rest as LegendListProps<ItemT>)} />;
}

export const KeyboardAwareLegendList: typeof NativeKeyboardAwareLegendList = HAS_KEYBOARD_CONTROLLER
  ? NativeKeyboardAwareLegendList
  : (FallbackKeyboardAwareLegendList as unknown as typeof NativeKeyboardAwareLegendList);

function fallbackUseKeyboardScrollToEnd(input: {
  readonly listRef: RefObject<LegendListRef | null>;
}) {
  return {
    freeze: false,
    scrollMessageToEnd: () => {
      input.listRef.current?.scrollToEnd({ animated: true });
    },
  };
}

export const useKeyboardScrollToEnd: typeof nativeUseKeyboardScrollToEnd = HAS_KEYBOARD_CONTROLLER
  ? nativeUseKeyboardScrollToEnd
  : (fallbackUseKeyboardScrollToEnd as unknown as typeof nativeUseKeyboardScrollToEnd);
