# FAQ

## Is Lens-Rig affiliated with T3 Code?

No. Lens-Rig is an unofficial fork based on the [T3 Code](https://github.com/pingdotgg/t3code) source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and related marks are trademarks of T3 Tools, Inc.; see [TRADEMARK.md](../../TRADEMARK.md). Report Lens-Rig problems in the [Lens-Rig repository](https://github.com/5dlabs/lens-rig/issues), not upstream.

## Is Lens-Rig a harness?

No. A harness is what turns an LLM into an agent: it gives the model tools, a way to call them, runs them, and hands the results back. Claude Code is an interface (the TUI, the Code tab in the desktop app) plus a harness underneath (the Anthropic Agent SDK). Codex is the same split: the app plus the Codex App Server. Lens-Rig uses those harnesses. It is not a harness, and it does not work without one.

Bring your own: Claude Code, Codex, Cursor, Grok Build, OpenCode, Google Antigravity, Pi, or Muse Code. [Provider setup](./install.md#providers)

## Why use Lens-Rig instead of Claude Code or the Codex app?

- Bring your own subscription. Claude, Codex, and whatever else you already have installed.
- Remote ready. Run `t3 up` on any machine and drive it from anywhere.
- Desktop, web, and mobile clients share the same threads.
- Open source under the MIT License.

[Install](./install.md)

## Can I use Lens-Rig with my Claude Code subscription?

Yes.

## How much does Lens-Rig cost?

Lens-Rig is free and open source (MIT). You bring your own subscription and still pay your provider like you already do.

Lens-Rig Connect currently uses the Lens-Rig Connect relay service operated by T3 Tools, Inc. Its account limits and plans are set by that service, not by Lens-Rig. If you hit limits or have issues, use LAN pairing or Tailscale instead. [Remote access](./remote-access.md)

## Can I connect more than 3 machines with Lens-Rig Connect?

Lens-Rig Connect lets each account connect up to 3 machines; linking a paid T3 Chat account raises that limit. See [More machines with T3 Chat](./remote-access.md#more-machines-with-t3-chat).

## Why is my Claude 5-hour limit draining so fast?

Lens-Rig drives Claude through Anthropic's Agent SDK. Agent SDK usage can drain your 5-hour limits faster than using Claude Code directly. This does not affect weekly limits.

## How do I use Lens-Rig remotely?

Your agents run wherever Lens-Rig runs: your desktop, a server, a VPS. Run `t3 up` on that machine, then connect to it from another device. Lens-Rig Connect, LAN pairing, and Tailscale all work. [Remote access](./remote-access.md)

## How do I use Lens-Rig on my phone?

Install the mobile app (see [Mobile setup](./install.md#mobile-app)), then connect it to your computer with a pairing link or Lens-Rig Connect. The phone is a remote. Your computer does the work and needs to stay on. [Remote access](./remote-access.md)

## Why does Lens-Rig Connect keep disconnecting?

If it keeps dropping, open **Settings > Environments**, find the machine, and select **Details**. The first part marked as failed is the cause. Tailscale works well as a fallback. [Lens-Rig Connect troubleshooting](./t3-connect-troubleshooting.md)

## Will I get banned for using my subscription?

Lens-Rig drives each provider through that provider's own CLI, SDK, or ACP bindings, signed in with your account. Each provider's terms of service still apply to how you use it; check them if you are unsure.

## Can I add a bunch of accounts for one provider?

Lens-Rig does not switch between accounts automatically. A separate work account is fine. Setup for two: [Codex](./providers-codex.md#use-multiple-accounts) · [Claude](./providers-claude.md#separate-accounts-or-configurations). For a bigger pool, manage accounts outside Lens-Rig with a self-hosted proxy like [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI), and check each provider's terms first. After you set up a hub, Lens-Rig can show its pooled limits under Usage. [Connect a hub](./usage.md#connect-a-cliproxyapi-hub)

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in Settings and give it its own keys and endpoint. Claude has a full OpenRouter recipe. Your subscription setup stays untouched. [OpenRouter](./providers-claude.md#openrouter) · [Provider instances](./install.md#providers)

## Does Lens-Rig support local models?

Not directly. Lens-Rig drives the providers listed in [Provider setup](./install.md#providers).

## Does my code go to anyone else's servers?

No. Your code and prompts go from your machine to your provider (Anthropic, OpenAI, etc.). With Lens-Rig Connect, traffic rides a Cloudflare tunnel (`cloudflared` on your machine); the relay sets up the link but does not proxy your HTTP or WebSocket sessions. The server does send basic product usage events (provider, model, token totals) with no prompts or file contents, by default to an endpoint operated by upstream T3 Tools, Inc. Set `T3CODE_TELEMETRY_ENABLED=false` to turn that off. [Product usage data](./telemetry.md)

## Worktrees are eating my disk. How do I clean them up?

Open **Settings → Worktrees → Cleanup** and turn on automatic worktree cleanup. You can also run it now from there. [Storage cleanup](./project-settings.md#storage-cleanup)

## Is there voice input?

Yes. On iPhone and Android, dictation uses on-device speech by default; you can opt in to a paired environment instead. Web and desktop require you to choose an environment first. The transcript goes into your draft for review. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three. One catch: there is no `t3` binary for Intel Macs, so use the desktop app there. Windows users can also run agents inside WSL. [Install](./install.md)

## Why is my provider not showing up?

Almost always, the CLI is not installed or not on the `PATH` of the machine that runs the server. (Not your phone. The computer.) Log in on that machine first, like `codex login` or `claude auth login`. Still missing? Point **Binary path** at it in provider settings. [Provider setup](./install.md#providers)
