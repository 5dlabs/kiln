import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedSvg = withUniwind(Svg);

/**
 * Semantic vector glyph for Superbot's one-tap "Open" entry (reference 01 Open):
 * warm monochrome outline of two interleaved chat contours with open breathing gaps.
 */
export const SUPERBOT_OPEN_GLYPH_PATHS = {
  upperContour:
    "M6.4 3.8H12.5C14.75 3.8 16.4 5.35 16.4 7.4C16.4 9.45 14.75 11 12.5 11H6.6C5.45 11 4.45 11.6 3.3 12.85C3.05 13.1 2.7 12.9 2.75 12.55L3.05 10.15C2.5 9.4 2.2 8.45 2.2 7.4C2.2 5.35 4.05 3.8 6.4 3.8Z",
  lowerContour:
    "M9 13.7C7.7 14.3 6.9 15.35 6.9 16.6C6.9 18.55 8.65 19.9 11 19.9H16.8L18.95 21.25C19.25 21.45 19.6 21.2 19.55 20.85L19.3 19.05C20.8 18.35 21.8 17.05 21.8 15.45C21.8 13.3 20.4 11.7 18.45 11",
} as const;

export const SUPERBOT_OPEN_DEFAULT_COLOR = "#F3EFE6";

export function SuperbotOpenGlyph(props: {
  readonly size: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
  readonly testID?: string;
}) {
  return (
    <ThemedSvg
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      color={props.colorClassName ? props.color : (props.color ?? SUPERBOT_OPEN_DEFAULT_COLOR)}
      colorClassName={props.colorClassName}
      accessible={false}
      testID={props.testID ?? "superbot-open-glyph"}
    >
      <Path d={SUPERBOT_OPEN_GLYPH_PATHS.upperContour} />
      <Path d={SUPERBOT_OPEN_GLYPH_PATHS.lowerContour} />
    </ThemedSvg>
  );
}
