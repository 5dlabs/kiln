# Lens-Rig for iOS

## Overview

Apply the [iPhone product brief](PRODUCT.md) to Settings, workspace navigation, conversation, and Talk. The same thread can be open on another client. Keep its identity recognizable while using iOS navigation and presentation.

## Colors

Use [the generated theme tokens](generated-uniwind-themes.css) for screen, grouped card, thread canvas, selection, composer, and foreground roles. Resolve the selected theme for native controls as well as React Native views. The default dark primary is `#346bf1`. Named themes have their own values.

## Typography

Use the text roles and font mappings in [the mobile stylesheet](global.css). It declares DM Sans families and the iOS monospace family for code. Check secondary text and action labels at larger accessibility sizes.

## Layout

Respect the root safe-area provider, native stack insets, and keyboard when placing the composer or Talk controls. Check the bottom edge with the keyboard open and closed. Keep Settings rows readable and leave enough space for wrapped labels.

## Components

Follow the existing iOS workspace tab and stack implementations. Keep selection, VoiceOver labels, and a 44-point minimum hit area when adapting controls. Check empty and active threads separately. In Talk, make the listening state and Stop action distinguishable visually and by accessible name.

These notes describe the implementation and iOS review criteria. The reported visual regression still needs a known-good comparison.
