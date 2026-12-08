import { type ColorValue, Text } from "react-native";
import { withUniwind } from "uniwind";

// Text has no `color` prop for Uniwind to map `colorClassName` onto, so this component takes one.
function Wordmark(props: { readonly height: number; readonly color?: ColorValue }) {
  const fontSize = Math.round(props.height * 1.4);
  return (
    <Text
      accessibilityLabel="Lens-Rig"
      allowFontScaling={false}
      numberOfLines={1}
      className="font-t3-bold"
      style={{ fontSize, letterSpacing: -0.02 * fontSize, color: props.color }}
    >
      Lens-Rig
    </Text>
  );
}

export const LensRigWordmark = withUniwind(Wordmark);
