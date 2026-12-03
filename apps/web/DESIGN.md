# T3 Code desktop workspace

## Overview

The desktop renderer shares the [T3 Code product identity](../../PRODUCT.md). The sidebar locates the work, the conversation carries its history, and the composer addresses the selected thread. Use the existing desktop renderer components for these roles.

## Colors

Use the semantic variables in [the renderer stylesheet](src/index.css). Sidebar hover, active and selected rows have distinct tokens. Read foreground and background from the same theme, including for the composer and its adjoining surface.

## Typography

Use the configured system sans stack for navigation and prose, and the monospace stack for code, paths, and terminal output. Reserve the small metadata sizes for secondary details and keyboard hints.

## Layout

Keep sidebar controls aligned to the shared sidebar insets and gaps. Give the transcript the flexible space between navigation and the composer. Preserve keyboard focus and visible selection when switching threads.
