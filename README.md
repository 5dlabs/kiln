<h1 align="center">Lens-Rig</h1>

<p align="center">An open-source control plane for coding agents.</p>

<p align="center">
  <a href="https://lensrig.ai">Website</a> ·
  <a href="https://github.com/5dlabs/lens-rig">Source</a> ·
  <a href="./docs/README.md">Docs</a>
</p>

> **Lens-Rig is an unofficial fork based on the T3 Code source code (https://github.com/pingdotgg/t3code).** It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and related marks are trademarks of T3 Tools, Inc.; see [TRADEMARK.md](./TRADEMARK.md). Source code is licensed under the MIT License; see [LICENSE](./LICENSE).

Lens-Rig runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from another device.

It works with Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Lens-Rig can control it.

## What you get

- **Your subscriptions.** Lens-Rig does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and mobile.** One server, and every client shows the same threads.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or a relay ([remote access](./docs/user/remote-access.md)).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature. A dropped frame is a bug.
- **Open.** MIT licensed.

## Install

Lens-Rig is built from source. The official T3 Code downloads, install scripts, npm package, and app store listings install upstream T3 Code, not Lens-Rig.

```bash
git clone https://github.com/5dlabs/lens-rig
cd lens-rig && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

Prebuilt releases, when published, are on [GitHub Releases](https://github.com/5dlabs/lens-rig/releases). [Install Lens-Rig](./docs/user/install.md) has the details. The command-line entry point is still named `t3`.

### Sign in to an agent

Lens-Rig needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Report Lens-Rig issues at [github.com/5dlabs/lens-rig/issues](https://github.com/5dlabs/lens-rig/issues), not in the upstream T3 Code repository.
- Build from source with the [development runbook](./docs/operations/development.md#first-checkout). The [architecture overview](./docs/internals/overview.md) explains how it works.

## License

Source code is licensed under the [MIT License](./LICENSE). The license does not grant rights to T3 Tools, Inc.'s trademarks; see [TRADEMARK.md](./TRADEMARK.md).
