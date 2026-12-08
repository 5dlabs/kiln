# Lens-Rig

Lens-Rig is an open-source control plane for coding agents. Developers use it to choose a project and checkout, start a thread, direct an agent, and review its work. A desktop can host the environment while another client follows the same work remotely.

## Product identity

Use the same project, environment, checkout, and thread names across clients. Keep the active environment and target visible when a user is about to send work. Use direct language for actions and distinguish connection state from agent activity so users can tell whether their request reached the host.

## Core workflow

Help developers return to the right thread, understand what changed, and decide what to do next. Keep conversation, code, and review legible during long sessions. Preserve responsiveness as histories grow and connections change.

## Platforms

The desktop workspace renders from `apps/web` inside the Electron host in `apps/desktop`. The iPhone client lives in `apps/mobile`. Each renderer has its own design guidance. This brief supplies their shared product identity.
