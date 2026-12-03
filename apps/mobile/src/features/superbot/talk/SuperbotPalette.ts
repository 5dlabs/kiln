/**
 * Warm graphite / ivory + copper / rose palette for the iPhone-first Superbot experience.
 * Intentionally avoids cyan, teal, and cool-blue tints, and carries zero beUI dependency.
 */
export const SUPERBOT_PALETTE = {
  /** Warm obsidian-graphite canvas. */
  canvas: "#141110",
  /** Elevated pill / bar surface. */
  surface: "#211C1A",
  /** Slightly brighter interactive / popover card surface. */
  surfaceElevated: "#2A2320",
  /** Warm hairline border. */
  border: "rgba(243, 235, 225, 0.12)",
  /** Subtle copper-tinted border for active/running indicators. */
  copperBorder: "rgba(210, 139, 86, 0.42)",
  /** Warm ivory primary foreground. */
  ivory: "#F3EFE6",
  /** Warm sand secondary text. */
  sand: "#C7BCAE",
  /** Muted taupe tertiary text. */
  muted: "#95887C",
  /** Primary warm copper accent (running count, focus, send, active metadata). */
  copper: "#D28B56",
  /** Soft copper fill for active badges and pills. */
  copperTint: "rgba(210, 139, 86, 0.16)",
  /** Bright ember highlight for orb & active indicators. */
  ember: "#E4A472",
  /** Muted rose secondary warmth (orb depth, mascot hood). */
  rose: "#8F4F52",
  /** Deeper plum-rose for mascot silhouette. */
  plumRose: "#6E4348",
  /** Destructive warm coral-rose for End Talk & error states. */
  coralRose: "#D94E4A",
  /** Soft rose fill for alerts & muted audio pills. */
  roseTint: "rgba(217, 78, 74, 0.16)",
  /** Dim backdrop behind anchored popovers. */
  scrim: "rgba(12, 9, 8, 0.56)",
} as const;
