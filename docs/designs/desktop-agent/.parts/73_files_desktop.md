### Desktop shell (T3 Code fork) file list

Written against these drafting baselines, none of which is a decision: Decision 1 Option A (T3 server in the bot); Decision 7 Hermes Option B (ACP flavor package), OpenClaw Option C (native gateway adapter), Prime Agent Option A (seeded Local ACP command); Decision 9 Option A; Decision 15 Option C; Decision 18 Option A (ElevenLabs plus local); Decision 60 Option B; Decision 61 Option C; Decision 62 Option A; Decision 63 Option B.

Paths are relative to `/Users/edge/t3code`. Files to modify were confirmed to exist unless marked "(path unverified)". New files follow the layout of `packages/provider-kiro` (ACP flavor) and `packages/provider-pi` (native adapter). affectUI install files and connector screens are listed by `.parts/31_affectui_connectors.md`, not here.

Before any file below is written, three checks from the Verification Plan gate the work: `prime-agent --help` lists `--mode acp`; Hermes delegation is visible in a recorded `hermes acp` transcript; the OpenClaw gateway handshake works with protocol 4 against the installed version.

#### Hermes: ACP flavor package

#### `packages/provider-hermes/package.json` (Create)

- **Type / Scope**: Workspace package manifest.
- **Proposed Changes**: Exports `./client`, `./settings`, `./server`, `./testing`, same as Kiro. Depends on `@t3tools/provider-core`, `@t3tools/provider-acp`, contracts and shared only.

#### `packages/provider-hermes/tsconfig.json` (Create)

- **Type / Scope**: TypeScript project config.
- **Proposed Changes**: Copy of Kiro's config so the package is typechecked per package by `vp run typecheck`.

#### `packages/provider-hermes/src/settings.ts` (Create)

- **Type / Scope**: Instance settings schema.
- **Proposed Changes**: `makeProviderSettingsSchema` with `makeBinaryPathSetting("hermes")` and an optional `hermesHome` path passed to the process as `HERMES_HOME`. `enabled` defaults to false. T3 does not parse `config.yaml`.

#### `packages/provider-hermes/src/client.ts` (Create)

- **Type / Scope**: `ProviderClientDefinition`, browser and React Native safe.
- **Proposed Changes**: Label, plain-data icon, badge, and `environmentFields` for the model provider keys Hermes reads from the environment. Needed so web and mobile draw the provider without a per-driver branch.

#### `packages/provider-hermes/src/server.ts` (Create)

- **Type / Scope**: Server entry.
- **Proposed Changes**: Re-exports the driver and adapter driver for `builtInDrivers.ts`.

#### `packages/provider-hermes/src/server/driver.ts` (Create)

- **Type / Scope**: `ProviderDriver` (`driverKind: "hermes"`).
- **Proposed Changes**: Builds the provider instance from settings, strips ambient credentials the instance did not configure, wires status and the adapter.

#### `packages/provider-hermes/src/server/adapter.ts` (Create)

- **Type / Scope**: `AcpAdapterV2Flavor` over `makeAcpAdapterV2`.
- **Proposed Changes**: Implements `extractSubagentUpdate`, `extractSubagentSessionEvent` and `extractSubagentEndNotice` for `delegate_task`, if the recorded transcript shows delegation over ACP. If it does not, subagent capability stays off and this file shrinks to capability overrides.

#### `packages/provider-hermes/src/server/acpSupport.ts` (Create)

- **Type / Scope**: Spawn arguments and permission mapping.
- **Proposed Changes**: Spawns `hermes acp`. Passes Hermes' own option ids (allow once, session, always, deny) through unchanged. Every request keeps a decline option.

#### `packages/provider-hermes/src/server/status.ts` (Create)

- **Type / Scope**: Version, auth and model probe.
- **Proposed Changes**: `hermes --version` and a model listing that does not open a session. Sets `supportedRuntimeModes` to what Hermes enforces. Reports a warning when `approvals.mode` is not `manual` only if that can be read without parsing the YAML file (unverified); otherwise the user doc states it.

#### `packages/provider-hermes/src/testing.ts` (Create)

- **Type / Scope**: Test exports.
- **Proposed Changes**: Exposes internals the server replay testkit drives.

#### `packages/provider-hermes/src/server/driver.test.ts` (Create)

- **Type / Scope**: Unit test.
- **Proposed Changes**: Config decode, spawn arguments, environment stripping. Pure logic only.

#### OpenClaw: native gateway adapter

#### `packages/provider-openclaw/package.json` (Create)

- **Type / Scope**: Workspace package manifest.
- **Proposed Changes**: Same exports as above. No `json5` dependency: T3 does not read `openclaw.json`.

#### `packages/provider-openclaw/tsconfig.json` (Create)

- **Type / Scope**: TypeScript project config.
- **Proposed Changes**: Copy of Pi's config.

#### `packages/provider-openclaw/src/settings.ts` (Create)

- **Type / Scope**: Instance settings schema.
- **Proposed Changes**: Gateway URL (default `ws://127.0.0.1:18789`), a secret reference for the gateway token, optional binary path for the version probe. `enabled` defaults to false.

#### `packages/provider-openclaw/src/client.ts` (Create)

- **Type / Scope**: `ProviderClientDefinition`.
- **Proposed Changes**: Label, icon, badge, and the token as a secret environment field.

#### `packages/provider-openclaw/src/server.ts` (Create)

- **Type / Scope**: Server entry.
- **Proposed Changes**: Re-exports the driver and adapter driver.

#### `packages/provider-openclaw/src/server/driver.ts` (Create)

- **Type / Scope**: `ProviderDriver` (`driverKind: "openclaw"`).
- **Proposed Changes**: Builds the instance; no child process is spawned for turns, the adapter connects to a running gateway.

#### `packages/provider-openclaw/src/server/gatewayProtocol.ts` (Create)

- **Type / Scope**: Effect Schema for gateway frames.
- **Proposed Changes**: `req`, `res` and `event` frames, the `connect` handshake with `minProtocol` / `maxProtocol`, and the events the adapter reads (`chat`, `agent`, `session.*`, `exec.approval.requested`). External-format parsing, so it gets tests.

#### `packages/provider-openclaw/src/server/GatewaySession.ts` (Create)

- **Type / Scope**: WebSocket session service.
- **Proposed Changes**: Connect, challenge, `hello-ok`, request and response correlation, reconnect. Requests role `operator` with scopes `operator.read`, `operator.write` and `operator.approvals`.

#### `packages/provider-openclaw/src/server/adapter.ts` (Create)

- **Type / Scope**: `ProviderAdapterV2` implementation.
- **Proposed Changes**: `chat.send` for turns with `queueMode` mapped from T3's steer and queue; `chat.abort` for interrupt; `exec.approval.requested` to `runtime_request.updated` and `approval.resolve` from `respondToRuntimeRequest`; child session keys to `subagent.updated`. Fork and rollback capabilities off. How the thread's T3 MCP server is registered with the gateway is unverified and is the first thing to prove.

#### `packages/provider-openclaw/src/server/status.ts` (Create)

- **Type / Scope**: Status probe.
- **Proposed Changes**: Gateway `/readyz` and a version read. `supportedRuntimeModes` from the gateway's exec policy.

#### `packages/provider-openclaw/src/testing.ts` (Create)

- **Type / Scope**: Test exports.
- **Proposed Changes**: Exposes the frame decoder and a replay gateway for the server testkit.

#### `packages/provider-openclaw/src/server/driver.test.ts` (Create)

- **Type / Scope**: Unit test.
- **Proposed Changes**: Settings decode and frame decode cases that a real gateway cannot produce on demand.

#### Prime Agent: seeded Local ACP command

#### `apps/server/src/provider/ProviderInstanceRegistryHydration.ts` (Modify)

- **Type / Scope**: Provider instance seeding (today seeds Replay (dev)).
- **Proposed Changes**: Seed one disabled `acpRegistry` instance with `source: "local"`, `commandPath: "prime-agent"`, `commandArgs: ["--mode", "acp"]`, display name "Prime Agent". Seeded only when absent, never re-created after the user deletes it.

#### `docs/user/providers-acp.md` (Modify)

- **Type / Scope**: User guide.
- **Proposed Changes**: A short section: Prime Agent runs as a Local ACP command, it has no approval prompts, so it runs without approvals whatever the thread's permission mode says.

#### Registration shared by Hermes and OpenClaw (Kiro checklist)

#### `packages/contracts/src/model.ts` (Modify)

- **Type / Scope**: Driver kind constants, `DEFAULT_MODEL_BY_PROVIDER`, `PROVIDER_DISPLAY_NAMES`.
- **Proposed Changes**: Add `hermes` and `openclaw` entries. `ProviderDriverKind` is an open slug, so no enum changes.

#### `packages/contracts/src/settings.ts` (Modify)

- **Type / Scope**: Server and client settings schemas.
- **Proposed Changes**: Add both kinds to `DEFAULT_DISABLED_PROVIDER_DRIVERS`. Add the `voiceSpeech` key and keep `elevenLabs` decoding (see Voice). One file, two unrelated edits.

#### `apps/server/src/provider/builtInDrivers.ts` (Modify)

- **Type / Scope**: Driver registration.
- **Proposed Changes**: Import both drivers, extend `BuiltInDriversEnv` and `BUILT_IN_DRIVERS`. No usage reader entry.

#### `apps/server/src/provider/providerStatusCache.ts` (Modify)

- **Type / Scope**: `BUILT_IN_DRIVER_ORDER`.
- **Proposed Changes**: Add both kinds after the existing drivers.

#### `apps/server/src/provider/model-manifest.json` (Modify)

- **Type / Scope**: Compatibility policy.
- **Proposed Changes**: A policy entry per new driver and a bumped `updatedAt`.

#### `apps/server/src/policy/managedProviders.ts` (Modify)

- **Type / Scope**: Managed-policy client definition list.
- **Proposed Changes**: Add both client definitions so a machine policy can pin or disable them.

#### `apps/server/src/settingsSecrets.ts` (Modify)

- **Type / Scope**: Secret field registry.
- **Proposed Changes**: Add both client definitions (OpenClaw's gateway token is a secret) and the new voice vendor secrets.

#### `apps/server/package.json` (Modify)

- **Type / Scope**: Workspace dependencies and scripts.
- **Proposed Changes**: Add the two packages and the scripts `record:hermes-replay`, `record:openclaw-replay`, `record:prime-replay`.

#### `packages/client-runtime/src/providerClients.ts` (Modify)

- **Type / Scope**: Client provider registry read by web and mobile.
- **Proposed Changes**: Register both client definitions.

#### `packages/client-runtime/package.json` (Modify)

- **Type / Scope**: Workspace dependencies.
- **Proposed Changes**: Add the two packages.

#### `apps/web/src/components/settings/settingsSearch.ts` (Modify)

- **Type / Scope**: Settings search terms.
- **Proposed Changes**: Terms for Hermes, OpenClaw, Prime Agent, "cluster bots", and the new voice vendor names.

#### `apps/mobile/scripts/sync-context-chip-icons.mjs` (Modify)

- **Type / Scope**: Mobile icon sync script.
- **Proposed Changes**: Add both drivers so the mobile chip icons are generated.

#### `apps/mobile/src/lib/contextChipIcons.generated.ts` (Modify)

- **Type / Scope**: Generated file.
- **Proposed Changes**: Regenerated by the script above, with one PNG asset per new driver (asset path unverified).

#### `scripts/release-smoke.ts` (Modify)

- **Type / Scope**: Release smoke list.
- **Proposed Changes**: Add the two packages to the list the release smoke checks.

#### `package.json` (Modify)

- **Type / Scope**: Root manifest.
- **Proposed Changes**: Add the two packages where the root lists provider packages (exact line per research notes; unverified).

#### Provider tests, fixtures and recorders

#### `apps/server/scripts/record-hermes-acp-replay-fixture.ts` (Create)

- **Type / Scope**: Recorder script.
- **Proposed Changes**: Records `hermes acp` transcripts from the real binary, modelled on `record-kiro-acp-replay-fixture.ts`.

#### `apps/server/scripts/record-openclaw-gateway-replay-fixture.ts` (Create)

- **Type / Scope**: Recorder script.
- **Proposed Changes**: Records gateway frames. A new protocol needs its own recorder under the fork's rules.

#### `apps/server/scripts/record-prime-acp-replay-fixture.ts` (Create)

- **Type / Scope**: Recorder script.
- **Proposed Changes**: Records `prime-agent --mode acp` through the generic registry adapter. Created only after `--mode acp` is confirmed.

#### `apps/server/src/provider/HermesProvider.test.ts` (Create)

- **Type / Scope**: Provider status test.
- **Proposed Changes**: Probe parsing and unknown sign-in reported as unknown.

#### `apps/server/src/provider/OpenClawProvider.test.ts` (Create)

- **Type / Scope**: Provider status test.
- **Proposed Changes**: Same for the gateway probe.

#### `apps/server/src/orchestration-v2/Adapters/HermesAdapterV2.test.ts` (Create)

- **Type / Scope**: Adapter test.
- **Proposed Changes**: Failures a real Hermes cannot produce on demand. Protocol behaviour is proven by replays, not hand-written frames.

#### `apps/server/src/orchestration-v2/Adapters/HermesAdapterV2.testkit.ts` (Create)

- **Type / Scope**: Testkit.
- **Proposed Changes**: Wires the flavor to the orchestrator for replay tests.

#### `apps/server/src/orchestration-v2/Adapters/OpenClawAdapterV2.test.ts` (Create)

- **Type / Scope**: Adapter test.
- **Proposed Changes**: Reconnect, first-answer-wins on approvals, gateway errors.

#### `apps/server/src/orchestration-v2/Adapters/OpenClawAdapterV2.testkit.ts` (Create)

- **Type / Scope**: Testkit.
- **Proposed Changes**: Replay gateway wired to the orchestrator.

#### `apps/server/src/orchestration-v2/testkit/HermesReplayFixtures.integration.test.ts` (Create)

- **Type / Scope**: Replay integration test.
- **Proposed Changes**: Runs the shared scenarios Hermes supports through the real orchestrator, adapter and projections.

#### `apps/server/src/orchestration-v2/testkit/OpenClawReplayFixtures.integration.test.ts` (Create)

- **Type / Scope**: Replay integration test.
- **Proposed Changes**: Same for OpenClaw.

#### `apps/server/src/orchestration-v2/testkit/ProviderReplayFixtures.ts` (Modify)

- **Type / Scope**: Fixture registry.
- **Proposed Changes**: Register `hermes`, `openclaw` and the Prime registry transcripts.

#### `apps/server/src/orchestration-v2/testkit/ReplayRuntimeInstructions.ts` (Modify)

- **Type / Scope**: Per-provider replay instructions.
- **Proposed Changes**: Entries for the two new drivers.

#### `apps/server/src/orchestration-v2/testkit/fixtures/index.ts` (Modify)

- **Type / Scope**: Fixture index.
- **Proposed Changes**: Export the new transcripts.

#### `apps/server/src/orchestration-v2/testkit/fixtures/shared.ts` (Modify)

- **Type / Scope**: Shared fixture helpers.
- **Proposed Changes**: Add the two provider names to the shared scenario table.

#### `apps/server/src/orchestration-v2/testkit/fixtures/<scenario>/hermes_transcript.ndjson` (Create)

- **Type / Scope**: Recorded transcripts, one per scenario directory.
- **Proposed Changes**: `simple`, `multi_turn`, `queued_turn`, `turn_interrupt`, `message_steering`, `provider_thread_resume`, the `tool_call_*` approval cases, plus a Hermes-specific delegation fixture and one per terminal path.

#### `apps/server/src/orchestration-v2/testkit/fixtures/<scenario>/openclaw_transcript.ndjson` (Create)

- **Type / Scope**: Recorded transcripts.
- **Proposed Changes**: The same scenario set for the gateway, plus a child-session fixture.

#### `apps/server/src/orchestration-v2/testkit/fixtures/<scenario>/prime_registry_transcript.ndjson` (Create)

- **Type / Scope**: Recorded transcripts.
- **Proposed Changes**: `simple`, `multi_turn`, `turn_interrupt` only. No approval cases, because Prime Agent raises none.

#### Provider docs

#### `docs/user/providers-hermes.md` (Create)

- **Type / Scope**: User guide.
- **Proposed Changes**: Install, sign-in, and the one unintuitive point: set `approvals.mode: manual` in Hermes or approvals are raised only when a model decides.

#### `docs/user/providers-openclaw.md` (Create)

- **Type / Scope**: User guide.
- **Proposed Changes**: Gateway URL and token, required scopes, why the ACP bridge is not used.

#### `docs/user/install.md` (Modify)

- **Type / Scope**: Provider table.
- **Proposed Changes**: Rows for Hermes and OpenClaw; a line for Prime Agent pointing at the ACP page.

#### `docs/user/permission-modes.md` (Modify)

- **Type / Scope**: Permission mode differences per provider.
- **Proposed Changes**: Hermes and OpenClaw modes; Prime Agent has no gated mode; voice-started turns need a gated mode (Decision 9 baseline).

#### `docs/user/managed-policy.md` (Modify)

- **Type / Scope**: Managed policy reference.
- **Proposed Changes**: The two new driver ids in the list of drivers a policy can name.

#### `docs/README.md` (Modify)

- **Type / Scope**: Docs index.
- **Proposed Changes**: Links to the two new provider pages.

#### `README.md` (Modify)

- **Type / Scope**: Root readme provider list.
- **Proposed Changes**: Add Hermes and OpenClaw.

#### `AGENTS.md` (Modify)

- **Type / Scope**: Agent instructions.
- **Proposed Changes**: The provider lists in the first paragraph and in "Hit every surface" already omit Fx, Pi and Muse. Add those and the two new drivers so the per-adapter rule covers every adapter.

#### Voice: generalize `VoiceSpeechProvider`

#### `packages/contracts/src/voiceSession.ts` (Modify)

- **Type / Scope**: Voice session contracts.
- **Proposed Changes**: `VoiceConversationDestination.kind` becomes a vendor id (`elevenlabs` | `local`). Add `VoiceSpeechSettings` (vendor plus per-vendor settings) beside `ElevenLabsSettings`. Vendor-neutral `VoiceSessionError` messages. Add `focus_approval` to `VoiceLocalCommand`. Add a hold-to-talk client message pair (start, release).

#### `packages/contracts/src/voiceSession.test.ts` (Modify)

- **Type / Scope**: Contract test.
- **Proposed Changes**: A stored settings object with only `elevenLabs` still decodes and reads as vendor `elevenlabs`. Secret fields of each vendor are reported.

#### `apps/server/src/voice/VoiceSpeechProvider.ts` (Modify)

- **Type / Scope**: Speech service contract.
- **Proposed Changes**: `VoiceSpeechConfig` becomes a union tagged by vendor id instead of extending `ElevenLabsSettings`. The `connect` signature is unchanged.

#### `apps/server/src/voice/VoiceSpeechProviderRegistry.ts` (Create)

- **Type / Scope**: Effect service.
- **Proposed Changes**: Maps vendor id to an implementation and resolves the configured one. One layer that `server.ts` provides in place of the ElevenLabs layer.

#### `apps/server/src/voice/ElevenLabsVoice.ts` (Modify)

- **Type / Scope**: ElevenLabs implementation.
- **Proposed Changes**: Accept the `elevenlabs` member of the config union and register under that id. No behaviour change.

#### `apps/server/src/voice/ElevenLabsVoice.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: Follow the config type change.

#### `apps/server/src/voice/LocalVoice.ts` (Create)

- **Type / Scope**: Second implementation (Decision 18 baseline).
- **Proposed Changes**: Transcriber over the existing transcribe-cpp streaming service in `apps/server/src/speech/`; synthesizer over a local text-to-speech engine in a child process, emitting 24 kHz s16le PCM. The engine choice is a mechanical follow-up once the vendor decision is made.

#### `apps/server/src/voice/LocalVoice.test.ts` (Create)

- **Type / Scope**: Test.
- **Proposed Changes**: Partial and committed events in order; `cancel` stops audio for a context; failure maps to a `VoiceSessionErrorReason`.

#### `apps/server/src/voice/VoiceSessionService.ts` (Modify)

- **Type / Scope**: Session wiring.
- **Proposed Changes**: Resolve the provider from the registry and read `voiceSpeech` with the `elevenLabs` fallback. Accept hold-to-talk messages: forward audio only between start and release, commit on release.

#### `apps/server/src/voice/VoiceSessionService.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: Vendor selection; hold-to-talk commit on release; no audio forwarded outside a hold.

#### `apps/server/src/voice/VoiceSession.ts` (Modify)

- **Type / Scope**: Session state machine.
- **Proposed Changes**: A hold-to-talk state beside open-mic. Read-back of a relayed turn's final text through `spokenForm.ts` and the synthesizer.

#### `apps/server/src/voice/voiceRealtimeRoute.ts` (Modify)

- **Type / Scope**: Realtime route.
- **Proposed Changes**: Refuse with a clear error when the selected vendor is not `elevenlabs` (Decision 61 baseline).

#### `apps/server/src/server.ts` (Modify)

- **Type / Scope**: Layer composition.
- **Proposed Changes**: Provide the registry layer with both implementations.

#### `apps/server/src/serverSettings.ts` (Modify)

- **Type / Scope**: Settings persistence.
- **Proposed Changes**: Persist `voiceSpeech`; never rewrite or drop the legacy `elevenLabs` key on save.

#### `apps/server/src/serverSettings.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: A row for the legacy-only settings file and a row for both keys present.

#### `apps/web/src/components/settings/VoiceConversationSettings.tsx` (Modify)

- **Type / Scope**: Settings UI.
- **Proposed Changes**: A vendor select above the per-vendor fields; ElevenLabs fields shown only for that vendor; Realtime option hidden for other vendors.

#### `apps/web/src/components/settings/VoiceConversationSettings.browser.test.tsx` (Modify)

- **Type / Scope**: Browser test.
- **Proposed Changes**: Extend the existing case for vendor switching.

#### `apps/web/src/components/settings/VoiceConversationPanel.tsx` (Modify)

- **Type / Scope**: Settings UI.
- **Proposed Changes**: Vendor-neutral copy; push-to-talk mode control reusing `voiceShortcutMode`.

#### `apps/web/src/components/settings/VoiceSettingsPanel.tsx` (Modify)

- **Type / Scope**: Settings UI.
- **Proposed Changes**: Local vendor model status next to the existing dictation model controls.

#### `apps/web/src/components/settings/SecretsSettings.logic.ts` (Modify)

- **Type / Scope**: Secrets list logic (names ElevenLabs today).
- **Proposed Changes**: Read vendor secrets from the vendor list instead of one hard-coded entry.

#### `apps/web/src/speech/voiceConversationStatus.ts` (Modify)

- **Type / Scope**: Status text.
- **Proposed Changes**: Vendor-neutral messages.

#### `apps/web/src/speech/voiceConversationConsent.ts` (Modify)

- **Type / Scope**: Consent text and grant.
- **Proposed Changes**: Name the selected vendor; the local vendor needs no third-party consent.

#### `apps/web/src/speech/useVoiceConversationPushToTalk.ts` (Create)

- **Type / Scope**: React hook.
- **Proposed Changes**: Window key listener for hold-to-talk in a voice conversation, sharing the chord and threshold logic with `useDictationShortcut.ts`. Sends start and release to the session.

#### `apps/web/src/speech/useDictationShortcut.ts` (Modify)

- **Type / Scope**: Dictation shortcut hook.
- **Proposed Changes**: Extract the hold and toggle detection so both hooks use one implementation; yield the chord to the conversation hook while a conversation is active.

#### `apps/web/src/speech/voiceConversation.ts` (Modify)

- **Type / Scope**: Capture and playback client.
- **Proposed Changes**: Gate the capture stream on the hold state; expose a relay hook for Decision 62 (committed text out, text to speak in).

#### `packages/client-runtime/src/voice-conversation/session.ts` (Modify)

- **Type / Scope**: Shared session logic.
- **Proposed Changes**: Hold-to-talk state; relay of a committed turn to a thread on another environment with `inputOrigin: "voice"`; request read-back when that run ends.

#### `packages/client-runtime/src/voice-conversation/session.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: Relay sets the origin; read-back is requested once per run.

#### `apps/web/src/components/chat/ComposerVoiceConversationButton.tsx` (Modify)

- **Type / Scope**: Composer button.
- **Proposed Changes**: Held state and vendor-neutral tooltip.

#### `apps/web/src/components/chat/VoiceLiveTranscript.tsx` (Modify)

- **Type / Scope**: Caption strip.
- **Proposed Changes**: Show "hold to talk" idle text in push-to-talk mode. No layout change.

#### `docs/internals/voice-conversation.md` (Modify)

- **Type / Scope**: Internal doc.
- **Proposed Changes**: Rewrite the provider paragraph: one interface, a registry, Realtime as an ElevenLabs-only path, and the reason voice-origin turns carry an origin. Remove text the change makes inaccurate.

#### `docs/user/voice-conversation.md` (Modify)

- **Type / Scope**: User guide.
- **Proposed Changes**: Choosing a vendor, push-to-talk, and that voice cannot approve.

#### Decision 9 baseline enforcement

#### `packages/contracts/src/orchestrationV2.ts` (Modify)

- **Type / Scope**: Command and event schemas.
- **Proposed Changes**: Optional `inputOrigin: "voice"` on `message.dispatch` and on the persisted message. Optional so retained events keep decoding.

#### `apps/server/src/voice/VoiceThreadWork.ts` (Modify)

- **Type / Scope**: Spoken turn dispatch.
- **Proposed Changes**: Set `inputOrigin: "voice"` in `dispatchUtterance` and `submit`.

#### `apps/server/src/voice/VoiceThreadWork.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: Both call sites carry the origin.

#### `apps/server/src/orchestration-v2/CommandPolicy.ts` (Modify)

- **Type / Scope**: Delivery intent resolution.
- **Proposed Changes**: In `resolveDeliveryIntent`, a voice-origin message into a thread with a pending request that is not `user_input` resolves to `queue_after_active`, never to steer or restart.

#### `apps/server/src/orchestration-v2/CommandPolicy.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: Rows for voice origin with and without a pending approval, and with a pending `user_input` question.

#### `apps/server/src/orchestration-v2/Orchestrator.ts` (Modify)

- **Type / Scope**: Command handling.
- **Proposed Changes**: Pass the origin to `resolveMessageDispatchIntent`; refuse a voice-origin dispatch whose thread runtime mode is above `approval-required`, reusing `refuseAboveDispatchModeLimit`.

#### `apps/server/src/orchestration-v2/DispatchModeLimit.ts` (Modify)

- **Type / Scope**: Mode ceiling.
- **Proposed Changes**: A voice ceiling of `approval-required` applied to voice-origin commands. Whether the existing limit already covers user-created messages is unverified; this file changes only if it does not.

#### `apps/server/src/orchestration-v2/DispatchModeLimit.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: A voice-origin turn is refused in `full-access`, `auto` and `auto-accept-edits`, and accepted in `approval-required`.

#### `apps/server/src/mcp/toolkits/thread/handlers.ts` (Modify)

- **Type / Scope**: `t3_pending_request` handler.
- **Proposed Changes**: Refuse `respond` when the calling thread is the voice thread (`voiceRouterThreadId`). A server check, replacing reliance on prompt text.

#### `apps/server/src/mcp/toolkits/thread/tools.ts` (Modify)

- **Type / Scope**: Tool description (model-facing text).
- **Proposed Changes**: State the refusal. Model-facing text, so the evals named in `evals/README.md` are run before the change.

#### `apps/server/src/voice/turnFilter.ts` (Modify)

- **Type / Scope**: Local command classifier.
- **Proposed Changes**: Classify approve and decline words as `focus_approval`. The classifier never dispatches a command.

#### `apps/server/src/voice/VoiceWatch.ts` (Modify)

- **Type / Scope**: Report text for the voice thread.
- **Proposed Changes**: Say that the app will refuse an answer from the voice thread, so the prompt matches the enforcement.

#### `apps/server/src/voice/VoiceApprovalGuard.integration.test.ts` (Create)

- **Type / Scope**: Integration test through the real orchestrator.
- **Proposed Changes**: With a pending approval: a spoken "approve" leaves the request pending; a spoken task is queued and the request stays pending; the voice thread's `t3_pending_request respond` is refused. No sleeps: the test drains the effect worker.

#### `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx` (Modify)

- **Type / Scope**: Approval row.
- **Proposed Changes**: Accept focus from the `focus_approval` event and show a one-line hint that a click or key press is needed.

#### `apps/web/src/components/chat/usePendingThreadRequests.ts` (Modify)

- **Type / Scope**: Pending request hook.
- **Proposed Changes**: Expose a focus target for the newest pending approval of the active thread.

#### Bootstrap API key (Decision 63 baseline)

#### `apps/server/src/auth/BootstrapApiKey.ts` (Create)

- **Type / Scope**: Effect service.
- **Proposed Changes**: At start, read a key hash, a scope list and an expiry from the file named by a new `T3CODE_BOOTSTRAP_KEY_FILE` variable and register it as a scoped bearer session. Re-read on file change for rotation. The plain key never enters the pod.

#### `apps/server/src/auth/BootstrapApiKey.test.ts` (Create)

- **Type / Scope**: Test.
- **Proposed Changes**: A matching key gets exactly the listed scopes; an expired or malformed file grants nothing; rotation revokes the old key.

#### `apps/server/src/cli/config.ts` (Modify)

- **Type / Scope**: CLI and environment config.
- **Proposed Changes**: Read the new variable. Honoured only for `t3 serve`.

#### `apps/server/src/auth/RpcAuthorization.ts` (Modify)

- **Type / Scope**: Per-RPC scope table.
- **Proposed Changes**: Scopes for the three `clusterBots.*` methods. No change for the bootstrap key itself, which uses existing scopes.

#### `docs/internals/environment-auth.md` (Modify)

- **Type / Scope**: Internal doc.
- **Proposed Changes**: Add the pre-shared key as a fourth credential source and the reason it exists (a bot whose key is owned by an external secret store).

#### `apps/web/src/components/settings/AddEnvironmentDialog.tsx` (Modify)

- **Type / Scope**: Add environment dialog.
- **Proposed Changes**: Accept an API key as the credential in `remote` mode, beside the pairing code. Whether the connection runtime can already start from a bearer token without a pairing exchange is unverified.

#### `packages/client-runtime/src/connection/onboarding.ts` (Modify)

- **Type / Scope**: Environment onboarding.
- **Proposed Changes**: A bearer-key path that skips the pairing exchange and stores the key in the credential store.

#### `packages/client-runtime/src/connection/onboarding.test.ts` (Modify)

- **Type / Scope**: Test.
- **Proposed Changes**: A row for the bearer-key path, including a rejected key.

#### Cluster bots view (Decision 60 baseline)

#### `packages/contracts/src/clusterBots.ts` (Create)

- **Type / Scope**: Contracts.
- **Proposed Changes**: `ClusterBot`, `ClusterBotCondition`, `ClusterBotsSnapshot`, and inputs for suspend and resume. Mirrors `Agent.status` keys by name.

#### `packages/contracts/src/rpc.ts` (Modify)

- **Type / Scope**: WebSocket RPC table.
- **Proposed Changes**: `clusterBots.list`, `clusterBots.suspend`, `clusterBots.resume`.

#### `packages/contracts/src/clientRpcPermissions.ts` (Modify)

- **Type / Scope**: `CLIENT_GUARDED_RPC_SCOPES`.
- **Proposed Changes**: The two write methods under `environment:maintain`, so the UI can hide them when the grant is missing.

#### `apps/server/src/clusterBots/ClusterBotsService.ts` (Create)

- **Type / Scope**: Effect service.
- **Proposed Changes**: Calls the operator status API with a base URL from settings and an API key from the server secret store. One method per RPC, so the RPC handler and the MCP tool stay thin.

#### `apps/server/src/clusterBots/ClusterBotsService.test.ts` (Create)

- **Type / Scope**: Test.
- **Proposed Changes**: Decode of a status response, unreachable API mapped to a typed error, write methods refused when the operator reports them disabled.

#### `apps/server/src/ws.ts` (Modify)

- **Type / Scope**: RPC handlers.
- **Proposed Changes**: Three handlers that decode, call one service method and map errors.

#### `apps/server/src/mcp/toolkits/clusterBots/tools.ts` (Create)

- **Type / Scope**: MCP tool (path follows `toolkits/voice/tools.ts`).
- **Proposed Changes**: One read-only tool, `t3_cluster_bots_list`. No suspend or resume for agents.

#### `packages/client-runtime/src/state/clusterBots.ts` (Create)

- **Type / Scope**: Shared client state.
- **Proposed Changes**: Snapshot atom and the two commands through `createEnvironmentRpcCommand`, with `permissionAtom` for availability. Shared so mobile can adopt it later.

#### `apps/web/src/routes/_chat.settings.cluster-bots.tsx` (Create)

- **Type / Scope**: Route.
- **Proposed Changes**: Settings route for the page, same shape as `_chat.settings.connections.tsx`.

#### `apps/web/src/components/settings/ClusterBotsSettings.tsx` (Create)

- **Type / Scope**: Page component.
- **Proposed Changes**: Rows, condition badges, usage, last activity, actions, and empty, unreachable and not-configured states. Built from `components/ui` primitives; component choice per `.parts/31_affectui_connectors.md`.

#### `apps/web/src/components/settings/ClusterBotsSettings.logic.ts` (Create)

- **Type / Scope**: View logic.
- **Proposed Changes**: Sort order, condition to badge mapping, and matching a bot's endpoint to an already-added environment.

#### `apps/web/src/components/settings/ClusterBotsSettings.logic.test.ts` (Create)

- **Type / Scope**: Unit test.
- **Proposed Changes**: The mapping and the matching. No browser test.

#### `apps/web/src/components/settings/SettingsSidebarNav.tsx` (Modify)

- **Type / Scope**: Settings navigation.
- **Proposed Changes**: A "Cluster bots" entry after Environments.

#### `apps/web/src/components/settings/ConnectionsSettings.tsx` (Modify)

- **Type / Scope**: Environments page.
- **Proposed Changes**: A link to the cluster bots page, so the feature is reachable from the page a user looks at first.

#### `docs/user/remote-access.md` (Modify)

- **Type / Scope**: User guide.
- **Proposed Changes**: A section "Bots in a cluster": add the status API, connect to a bot with its API key, what Suspended and Budget exceeded mean. Mobile is stated as not supported for the list.

#### Bot image support in the fork

#### `docs/operations/headless-bot-image.md` (Create)

- **Type / Scope**: Maintainer procedure.
- **Proposed Changes**: The headless start recipe the operator's bot image relies on: the build artifact to copy, `T3CODE_HOME` on the volume, `t3 serve --host 0.0.0.0 --port 3773`, `T3CODE_SERVER_BROWSER_SANDBOX=0`, the probe path `/.well-known/t3/environment`, the bootstrap key file, the policy file at `/etc/t3code/policy.json` with `remote` enabled, OTLP variables, and that a restart interrupts running turns. The Dockerfile itself lives in `agent-operator/images/`.

#### Mockups

#### Mockup generation task (no file in the fork)

- **Type / Scope**: Plan task.
- **Proposed Changes**: After Simon's go-ahead on affectUI captures and after the Magnific connector is authorized: generate the seven screens listed in "UI mockups" with the manifest recipe. Outputs stay in the Magnific project and are not committed, under the fork's rule against committing work artifacts.
