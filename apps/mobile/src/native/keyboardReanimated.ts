import { useReanimatedKeyboardAnimation as nativeUseReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useSharedValue } from "react-native-reanimated";

import { HAS_KEYBOARD_CONTROLLER } from "./keyboardController";

function fallbackUseReanimatedKeyboardAnimation() {
  const height = useSharedValue(0);
  const progress = useSharedValue(0);
  return { height, progress };
}

export const useReanimatedKeyboardAnimation: typeof nativeUseReanimatedKeyboardAnimation =
  HAS_KEYBOARD_CONTROLLER
    ? nativeUseReanimatedKeyboardAnimation
    : fallbackUseReanimatedKeyboardAnimation;
