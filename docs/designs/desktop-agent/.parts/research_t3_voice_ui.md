# Research: existing voice, approvals, UI, desktop (t3code fork)

Paths relative to `/Users/edge/t3code`. Read from source unless marked "unverified".

## 1. Voice code that already exists

Two separate features, both documented: `docs/internals/voice-input.md`, `docs/internals/voice-conversation.md` (user docs: `docs/user/voice-input.md`, `docs/user/voice-conversation.md`).

**A `VoiceSpeechProvider` already exists.** `apps/server/src/voice/VoiceSpeechProvider.ts:65` is an Effect `Context.Service` with one method, `connect(config, sinks) -> VoiceSpeechConnection` (`{transcriber, synthesizer}`). Interfaces: `VoiceTranscriber.send(pcm)` (:19), `VoiceSynthesizer.speak/cancel(contextId)` (:42), `VoiceSpeechSinks` (:49), events `partial|committed|failed` (:11) and `audio|done|failed` (:30).

- Only implementation: `apps/server/src/voice/ElevenLabsVoice.ts` (layer at :376), wired at `apps/server/src/server.ts:896`.
- It is not vendor-neutral yet: `VoiceSpeechConfig` (:59) extends `ElevenLabsSettings`; `VoiceConversationDestination.kind` is the literal `"elevenlabs"` (`packages/contracts/src/voiceSession.ts:59`); `VoiceSessionError` messages name ElevenLabs (:120); settings key is `elevenLabs` (`packages/contracts/src/settings.ts:1388`).
- Seam for the design: generalize this service's config/destination/settings and add a provider registry. Do not create a second interface.

**Voice conversation (two-way, web only; mobile has no client).**

- Capture: browser `getUserMedia` + AudioWorklet `t3-pcm-capture`, `apps/web/src/speech/voiceConversation.ts:168,200`; 16 kHz Float32 PCM in, 24 kHz s16le out.
- Mode 1, voice thread: client talks only to `/ws/voice-session` (`VOICE_SESSION_PATH`, voiceSession.ts:71). Server holds both ElevenLabs sockets (STT + TTS); key never reaches client. Session state machine: `apps/server/src/voice/VoiceSession.ts`, `VoiceSessionService.ts`, route `voiceSessionRoute.ts`.
- Mode 2, Realtime on any chat: browser holds the ElevenLabs Realtime socket using a one-minute secret from `apps/server/src/voice/ElevenRealtimeSecret.ts:20`; talks to `/ws/voice-realtime` (`voiceRealtimeRoute.ts`, client `apps/web/src/speech/elevenRealtimeConversation.ts`). This path bypasses `VoiceSpeechProvider`.
- Spoken turn -> thread turn: `apps/server/src/voice/VoiceThreadWork.ts:35` dispatches `message.dispatch` with text `"[voice] " + words`, `deliveryIntent: "auto"`, message id prefix `voice-message:`; Realtime uses `threads.sendToThread` (:52) with prefix `voice-message:realtime:`. `routerBrief.ts:30` prepends instructions for the provider only.
- "Voice steer": `auto` delivery starts a run or steers the running one, exactly like typing. The recent fixes concern a steer that commits after its turn ended (reply re-homed to the run that took it).
- Local commands handled without a model: `stop, quiet, resume, repeat, louder, quieter` (voiceSession.ts:96; classifier `apps/server/src/voice/turnFilter.ts:76`).
- MCP tools for the voice thread: `voice_say`, `voice_status`, `voice_watch`, `voice_health` (`apps/server/src/mcp/toolkits/voice/tools.ts:24-72`). `VoiceWatch.ts` reports other threads' results and pending requests to the voice thread.
- Shared client logic: `packages/client-runtime/src/voice-conversation/{session,playback}.ts`.

**Voice input (dictation into a composer draft; never submits a turn).**

- Controller: `packages/client-runtime/src/voice-input/controller.ts`; client-side transcriber contract `VoiceTranscriber` at `packages/client-runtime/src/voice-input/transcription.ts:25` (a second, client-side provider-like interface).
- Web: `apps/web/src/speech/useEnvironmentSpeechInput.ts`, `browserPcmCapture.ts:15`, `browserVoiceInput.ts`, grants in `voiceConsent.ts`.
- Server STT: local transcribe-cpp in a child process (`apps/server/src/speech/SpeechService.ts`, `native.ts`, `SpeechModelStore.ts`, streaming `stream.ts`, HTTP `http.ts`); cloud batch forwarding in `CloudSpeech.ts` with `CloudSpeechProvider = openai | xai | openrouter` (`packages/contracts/src/speech.ts:11`).
- Mobile: on-device by default; `apps/mobile/src/features/voice-input/*`, native module `apps/mobile/modules/t3-voice-transcription` (Apple speech, Google on Android).

**Existing voice UI (web).** `components/chat/VoiceLiveTranscript.tsx:11` (caption strip above composer, mounted `ChatComposer.tsx:3328`), `ComposerVoiceConversationButton.tsx:33`, `ComposerSpeechButton.tsx:91` (mic; `ChatComposer.tsx:3718`), `VoiceInputPill.tsx`, `VoiceInputErrorPill.tsx`, `VoiceInputSetup.tsx`, `components/sidebar/SidebarVoiceConversation.tsx:5`. Settings: route `routes/_chat.settings.voice.tsx`, `components/settings/VoiceSettingsPanel.tsx`, `VoiceConversationSettings.tsx`, `VoiceConversationPanel.tsx`, `CloudVoiceConfiguration.tsx`, `MicrophoneTest.tsx`, `MicrophoneOrderList.tsx`.

**Push-to-talk.** Dictation only: `apps/web/src/speech/useDictationShortcut.ts:63`, chord `mod+shift+d`, modes `auto|hold|toggle` (`voiceShortcutMode`, settings.ts:569), hold threshold 300 ms. It is a window key listener, not an OS-global hotkey. Voice conversation is open-mic with barge-in; no push-to-talk found there.

## 2. Can voice approve a pending approval?

No direct path found.

- `apps/server/src/voice/**` contains no `runtime-request.respond` dispatch and no approval decision; `turnFilter.ts` local commands exclude approve/deny ("yes" at :25 is a listening sound, ignored).
- The voice MCP toolkit has no approval tool. The thread toolkit's `t3_pending_request` answers `user_input` questions only: `readQuestion` filters `kind === "user_input"` (`apps/server/src/mcp/toolkits/thread/handlers.ts:53-78`), and its description says "this cannot approve a permission request" (`toolkits/thread/tools.ts:130`).
- `VoiceWatch.ts:59` tells the voice thread a pending approval is "a report for the user... Do not... approve, deny, answer or act on it".
- `apps/web/src/speech/**` and `packages/client-runtime/src/voice-conversation/**` have no approval references.

Indirect effects to design around:

- A voice-thread agent can answer another thread's `user_input` question via `t3_pending_request respond`, guided only by prompt text.
- In the web composer, sending a typed message over pending approvals declines them first (`apps/web/src/components/chat/useComposerSend.ts:963-1076`, `composerSend.logic.ts:62`). Dictated text sent through the composer takes this path. Whether a server-side spoken turn (`VoiceThreadWork`) affects pending approvals in the orchestrator: unverified.
- A spoken turn can start work in a thread whose runtime mode is `full-access` (the default, `packages/contracts/src/providerPolicy.ts:32`), where no approval is asked.

## 3. Approval model

- Contracts: `ProviderRequestKind = command | file-read | file-change | mcp-elicitation | permission` (`packages/contracts/src/providerPolicy.ts:49`); `ProviderApprovalDecision = accept | acceptForSession | acceptAlways | decline | cancel` (:58); `RuntimeMode = approval-required | auto-accept-edits | auto | full-access` (:25).
- Command: `runtime-request.respond` `{threadId, requestId, decision?, feedback?, answers?}` (`packages/contracts/src/orchestrationV2.ts:3375`). Client wrappers: `respondToThreadApproval` / `respondToThreadUserInput` (`packages/client-runtime/src/operations/commands.ts:961,974`).
- RPC and scope: sent through `ORCHESTRATION_V2_WS_METHODS.dispatchCommand`, which requires `AuthOrchestrationOperateScope` in `RPC_REQUIRED_SCOPES` (`apps/server/src/auth/RpcAuthorization.ts:40-42`). `CLIENT_GUARDED_RPC_SCOPES` (`packages/contracts/src/clientRpcPermissions.ts:19`) does not list `dispatchCommand`; approval is server-enforced only.
- UI: `components/chat/TimelinePendingApprovalRow.tsx:34`, `ComposerPendingApprovalActions.tsx:33`, `ChildThreadApprovals.tsx:78` (subagent approvals), hook `usePendingThreadRequests.ts:95`. Sidebar badge: `components/Sidebar.logic.ts:1216` ("Pending Approval"), `components/sidebar/SidebarThreadRow.tsx:765` ("Approval").

## 4. UI components (all under `apps/web/src/components`)

- Thread list: `Sidebar.tsx`, `Sidebar.logic.ts`, `sidebar/SidebarThreadRow.tsx`, `sidebar/SidebarChrome.tsx`, `ThreadStatusIndicators.tsx`.
- Work group / subagents: `chat/TimelineWorkGroupRows.tsx` (`WorkGroupSection` :59, `WorkingTimelineRow` :291, `LiveWorkEntryTimelineRow` :507), `chat/TimelineWorkEntryRow.tsx`, `chat/ProviderSubagentBar.tsx:14`, `chat/SubagentTooltipContent.tsx`, `chat/MessagesTimeline.tsx`.
- Composer: `chat/ChatComposer.tsx`, `ComposerFooterControls.tsx`, `ComposerPrimaryActions.tsx`, `ComposerBanner.tsx`, `ComposerBannerStack.tsx`.
- Model/provider picker: `chat/ProviderModelPicker.tsx`, `ModelPickerContent.tsx`, `ModelPickerSidebar.tsx`, `ComposerModelEffort.tsx`, `TraitsPicker.tsx`, `ProviderInstanceIcon.tsx`.
- Diff / changed files: `chat/ChangedFilesTree.tsx`, `DiffPanel.tsx`, `DiffPanelShell.tsx`, `RightPanelTabs.tsx`, `diffs/*`.
- Settings: nav `settings/SettingsSidebarNav.tsx:91-113`; providers `routes/_chat.settings.providers.tsx` + `settings/ProviderSettingsPanel.tsx`, `AddProviderInstanceDialog.tsx`; connections/environments `routes/_chat.settings.connections.tsx` + `settings/ConnectionsSettings.tsx`, `AddEnvironmentDialog.tsx`, `EnvironmentRow.tsx`, `SavedEnvironmentRows.tsx`. No "cluster bot status" view exists.

## 5. Design system

Primitives: `apps/web/src/components/ui/` (about 50 files: button, badge, dialog, menu, popover, select, sheet, sidebar, switch, table, toast, tooltip, wizard...). `docs/internals/web-ui.md`:

- Use `components/ui` primitives; never style a raw button/input/select/textarea to mimic one.
- Tailwind classes on the owning component; global CSS only for what classes cannot express; no static inline styles; theme rules via `@variant dark/light`.
- Compose from slot objects; `ComposerBanner` / `ComposerBannerStack` are the reference; repeated treatments become a variant or slot.
- In large components (`ChatView`, `ChatComposer`) write plain handlers and wrap with `useStableCallback` only where they leave the component.
- Every file must compile under React Compiler; `useMemo`/`useCallback` are lint errors; `reactCompilerCoverage.test.ts` enforces.

## 6. Desktop (`apps/desktop`)

- Electron main: `src/main.ts` composes Effect layers (`app/`, `backend/`, `electron/`, `ipc/`, `permissions/`, `preview/`, `snapShot/`, `ssh/`, `wsl/`, `window/`, `updates/`).
- IPC: channel names in `src/ipc/channels.ts` (about 135 `desktop:*` channels), handlers `src/ipc/DesktopIpcHandlers.ts` and `src/ipc/methods/*`, renderer bridge `window.desktopBridge` at `src/preload.ts:106`, types in `packages/contracts/src/ipc.ts`.
- Server: spawned as a child process with `ELECTRON_RUN_AS_NODE=1` running `apps/server/dist/bin.mjs` (`src/backend/DesktopBackendConfiguration.ts:364,540`; lifecycle `DesktopBackendManager.ts:473`, `DesktopBackendPool.ts`). The renderer connects over WebSocket.
- Microphone: packaging sets `NSMicrophoneUsageDescription` and the `com.apple.security.device.audio-input` entitlement (`scripts/build-desktop-artifact.ts:2850,1398`). Capture is renderer `getUserMedia`. No `askForMediaAccess("microphone")` call found in `apps/desktop/src`; `MacPermissions` (`src/permissions/MacPermissions.ts:11`) shows a helper window and is used for screen recording. Main-window session permission handler: none found in `window/DesktopWindow.ts` (unverified beyond grep); `preview/BrowserSession.ts:618` sets handlers for preview partitions only.
- Global hotkeys: `Electron.globalShortcut` is used only by Snap Shot (`src/snapShot/DesktopSnapShot.ts:745,1344`), which also has a shortcut-conflict check channel. There is no voice or push-to-talk global shortcut. Voice-related IPC is limited to preview annotation dictation (`PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL`, channels.ts:133-134).
