import type { SVGProps } from "react";

/**
 * Selected Superbot entry glyph ("01 Open"):
 * Warm monochrome outlined interleaved conversation bubbles (closed upper-left bubble
 * with bottom-left tail, open interleaved lower-right bubble with bottom-right tail).
 * Replaces the composer Talk waveform while leaving dictation untouched.
 */
export function SuperbotOpenGlyph({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-slot="superbot-open-glyph"
      data-glyph="superbot-01-open"
      className={className}
      {...props}
    >
      {/* Upper-left closed pill bubble with bottom-left speech tail */}
      <path d="M6.8 4.4h6.4a3.6 3.6 0 0 1 0 7.2H7.4l-3.4 2.1.6-2.9A3.6 3.6 0 0 1 6.8 4.4Z" />
      {/* Lower-right open interleaved pill bubble with bottom-right speech tail */}
      <path d="M8.6 14.3a2.9 2.9 0 0 0 2.3 4.7h5.8l2.5 1.8-.3-2.4a3.55 3.55 0 0 0-.2-6.6" />
    </svg>
  );
}
