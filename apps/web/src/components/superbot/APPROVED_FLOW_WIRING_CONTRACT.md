# Superbot Desktop Approved-Flow Wiring Contract

- **Request ref:** `superbot-approved-flow-wiring-slice-20261201`
- **Base commit:** `afbdbf0` (verified one-tap launch candidate, `01 Open` glyph; NOT broad public cutover)
- **Visual reference:** Approved 4-panel flow (`ref-four-panel.png`, warm graphite/ivory palette, zero cyan/teal, zero paid/licensed beUI dependency)
- **Scope:** Smallest real desktop vertical slice isolated to `apps/web` (zero edits to canonical `/Users/edge/t3code`, `apps/mobile`, `packages/*`, or `apps/server`)

---

## 1. Existing Source & Contract Audit (Proven/Reusable vs. Missing/Deferred)

| Capability                                                                                                                                                                                                             | Status in Baseline (`afbdbf0`)                                                                                         | Action in This Slice                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One-tap `01 Open` glyph entry in New Chat/composer, keeping dictation (`ComposerSpeechButton`) separate                                                                                                                | **Proven & reusable** (`SuperbotOpenGlyph.tsx`, `ComposerVoiceConversationButton.tsx`, `registerPopoutHostController`) | Preserve intact; verify end-to-end entry into the approved desktop surface                                                                                                                                                                              |
| Persistent main Superbot thread independent of Talk audio                                                                                                                                                              | **Proven & reusable** (`useSuperbotThread.ts`, `resolveSuperbotConversationThreadId`)                                  | Preserve; **End Talk** ends audio only and keeps conversation history + composer active                                                                                                                                                                 |
| Live Talk lifecycle (`connecting`, `listening`, `thinking`, `speaking`, `error`, `idle`) + Mic mute + Barge-in (`interruptVoiceConversation`) + 30 Gemini Live voices + Harness/Model selector                         | **Proven & reusable** (`voiceConversation.ts`, `superbotSurfaceStore.ts`, `SuperbotPopoutHost.tsx`)                    | Wire directly into the approved surface controls without restarting audio on cosmetic/scope changes                                                                                                                                                     |
| Project & Work Thread catalog (`projectId`, `projectName`, `progress: { status, label, tone }`) + local selection (`selectSuperbotTask`)                                                                               | **Proven & reusable** (`@t3tools/shared/superbotTaskPicker`, `superbotTaskContext.ts`)                                 | Surface as top `Harness` + `Thread` controls, `Project · <name>` filter, and `<N> threads running >` project status popover                                                                                                                             |
| Selected work thread real projection (`messages`, `turnItems`, `visibleTurnItems`: `command_execution`, `file_change`, `file_search`, `web_search`, `dynamic_tool`, `subagent`, `todo_list`, `error`, `system_notice`) | **Proven & reusable** (`useThreadProjection` / `OrchestrationV2ThreadProjection`)                                      | Project strictly into collapsible `Thread updates` tiles (plain-language collapsed, real tool/step detail on expand, pause tiles only); never fabricate items                                                                                           |
| Speaker output mute (mute playback without ending Talk)                                                                                                                                                                | **Missing** (`voiceConversation.ts` had `micMuted` only)                                                               | **Wire for real** in `apps/web/src/speech/` (`liveKitRoomTransport.ts`, `elevenRealtimeConversation.ts`, `voiceConversation.ts`): mutes `AudioContext` master gain + attached LiveKit `<audio>` elements while keeping Talk live                        |
| Cosmetic presence (`Orb` default + optional `Mascot` + quiet zero-footprint `Appearance` overlay)                                                                                                                      | **Missing** (incumbent used beUI `VoiceAgentSession` / `VoiceAgentOrb`)                                                | **Replace beUI** inside `SuperbotPopoutHost.tsx` with dedicated warm graphite/ivory `SuperbotApprovedSession` + `SuperbotVisualPresence` (`Orb` default, minimal geometric SVG `Mascot`, zero-footprint `Appearance` popover, `prefers-reduced-motion`) |
| Composer `+` attachment upload intake                                                                                                                                                                                  | **Missing** in base                                                                                                    | Uses the main composer intake and provider payload helpers for images and supported files; submits to the Superbot conversation, not the selected work thread.                                                                                          |
| Server-backed `SuperbotConversationAttributionRecord` & cross-thread voice relay (`2600f322a`)                                                                                                                         | **Missing in `afbdbf0`** (lives in private candidate `2600f322a`)                                                      | Derive real originating thread labels from existing `OrchestrationV2ConversationMessage` (`senderThreadId`, `notification.summary`) with clean seam for `2600f322a`                                                                                     |
| Live audible LiveKit / provider / mic-speaker hardware check                                                                                                                                                           | **Out of scope** (no live provider calls)                                                                              | Explicitly reported as unverified; unit + Playwright Chromium browser tests verify all state & DOM behavior                                                                                                                                             |

---

## 2. State Ownership & Invariants

1. **Persistent Superbot Thread vs. Optional Talk Audio:**
   - `conversationThreadId` (resolved via `resolveSuperbotConversationThreadId`) owns durable conversation messages (`conversationProjection.projection.messages`).
   - Talk audio (`useVoiceConversation()`) is optional and independent: focusing/docking/reopening, switching Project/Harness/Work Thread, toggling `Orb`/`Mascot`, collapsing/pausing `Thread updates`, or toggling Speaker/Mic mute NEVER stops or restarts Talk and NEVER changes `conversationThreadId`.
   - **End Talk** calls `stopVoiceConversation()` only. The persistent Superbot window, transcript history, selected work-thread context, and text composer remain open and usable.
2. **Project -> Harness -> Work Thread Scoping:**
   - **Project selector (`Project · <name>` or `All projects`):** Filters the `Thread` dropdown and `<N> threads running >` popover to that project (defaulting to the selected work thread's project when present, or the sole project when only one exists). Changing project filter never drops or mutates the persistent Superbot thread or live audio.
   - **Harness selector:** Existing `buildSuperbotHarnessOptions` + `updateThreadMetadata` + `syncRealtimeVoiceModelSelection`.
   - **Work Thread selector (`Thread`):** Scopes `Thread updates` and optional `superbot-task` turn context via `selectSuperbotTask`. Includes a `No thread selected` option to inspect Superbot standalone.
   - **`<N> threads running >` pill:** Counts real `progress.status === "running"` threads within the active project scope; clicking opens the `Threads in <project>` popover listing all threads in that project with real status (`Running`, `Waiting`, `Done`, `Idle`, `Failed`) and one-click thread switching.
3. **Strict Attribution & Work-Feed Separation:**
   - **Conversation transcript (always visible):**
     - Displays warm speaker headers with timestamps (`You · HH:MM`, `Superbot · HH:MM`, or the retained real originating thread name `<Thread Title> · HH:MM` resolved from `message.senderThreadId` / `message.notification.summary`).
     - Switching the selected work thread MUST NOT rewrite prior speaker labels in the conversation transcript.
     - Raw tool/work items (`command_execution`, `file_change`, `dynamic_tool`, etc.) are NEVER projected into the conversation transcript.
   - **Collapsible `Thread updates` feed (strictly read-only, scoped to selected work thread):**
     - Header bar: `Thread updates` toggle (`aria-expanded`), optional `Paused · N new` pill, and `Pause` / `Resume` button when expanded (pauses tile list updates ONLY; audio and conversation stay live; `Resume` flushes buffered real updates).
     - Collapsed tile: plain-language summary line + `<Selected Thread Name> · <relative age>` + expand chevron.
     - Expanded tile: reveals real step rows (`command_execution`, `file_change`, `file_search`, `web_search`, `dynamic_tool`, `subagent`, `todo_list`, `error`, `system_notice`) or real selected-thread dialogue excerpts when no tool items exist.
     - Empty/unselected state: honest empty copy (`Select a work thread to follow updates.` or `No updates in <Thread Title> yet.`). Zero fabricated or mock updates.
4. **Orb Default + Quiet Zero-Footprint Appearance Overlay:**
   - Default visual presence is the warm radial **Orb** (`appearance: "orb"`), reacting to real `activity` MotionValue and lifecycle status (`connecting`, `listening`, `thinking`, `speaking`, `error`, `idle`).
   - Optional secondary **Mascot** (`appearance: "mascot"`) is an original, clean minimal geometric SVG silhouette in warm graphite/amber/ivory (zero licensed assets).
   - Quiet circular gear button (`aria-label="Appearance"`, `aria-haspopup="menu"`, `aria-expanded`) is absolutely positioned beside the visual presence (zero layout shift / zero layout footprint). Its popover (`Orb` / `Mascot`) appears only on interaction, closes on selection/Escape/outside click, persists locally in `superbotSurfaceStore`, and switches cleanly on the same live call.
   - All orbital/pulse animations honor `@media (prefers-reduced-motion: reduce)`.
5. **Composer & Bottom Audio Controls:**
   - Composer row: `+` attachment button with the same server capability limit and image fallback as the main composer, `Message Superbot` input (`aria-label="Send a text message to Superbot"` preserved for accessibility & tests), circular up-arrow Send button (`aria-label="Send message"`).
   - Bottom 3-control audio bar:
     1. **Speaker** mute toggle (`aria-label="Mute speaker"` / `"Unmute speaker"`, `aria-pressed`), wired to `setVoiceConversationSpeakerMuted`.
     2. Central **End Talk** (warm coral-red circle when active/connecting, `aria-label="End Talk"`), or **Start Talk** / **Retry Talk** when idle/ended/error.
     3. **Mic** mute toggle (`aria-label="Mute microphone"` / `"Unmute microphone"`, `aria-pressed`), wired to `setVoiceConversationMicMuted`.
   - Natural barge-in: existing `speechBargeInGate` stays intact; when `status === "speaking"`, clicking the orb/presence or pressing the `Interrupt` / `Stop speaking` affordance calls `interruptVoiceConversation()` without ending Talk.

---

## 3. Compatibility & Portability with Private Candidate `2600f322a`

To avoid conflicts when reconciling with `2600f322a` (`t3/superbot-six-lanes-candidate`):

- **`superbotSurfaceStore.ts`:** Export `nextSuperbotVoiceContextSeq()` (monotonic across popout mount/unmount cycles, reset in `resetSuperbotSurfaceStoreForTests`) plus `useSuperbotAppearance()` / `setSuperbotAppearance("orb" | "mascot")` so `2600f322a` adds zero conflicting store exports.
- **`SuperbotPopoutHost.tsx`:** Keep `SuperbotPopoutHostProps` backward-compatible (`onSendText`, `onStart`, optional `onOpenThread`), preserve `[data-slot="superbot-session-container"]`, `[data-superbot-thread-id]`, `[data-slot="superbot-popout-fallback"]`, `[data-slot="superbot-model-selector"]`, `[data-slot="superbot-voice-selector"]`, and keep presentation cleanly encapsulated in `SuperbotApprovedSession.tsx` so `2600f322a`'s `setRealtimeVoiceContext` and `projectSuperbotThreeSpeakerConversation` plug directly into `SuperbotPopoutHost` without rewriting UI components.
- **`superbotApprovedFlowProjection.ts`:** Pure TypeScript projection functions accepting `OrchestrationV2ConversationMessage` + optional explicit attribution (`speaker`, `speakerLabel`, `originThreadTitle`) so `2600f322a`'s `SuperbotConversationAttributionRecord` drops straight in later.

---

## 4. Visual & Craft Floor (Warm Graphite / Ivory)

- Scoped CSS tokens in `apps/web/src/components/superbot/superbot-approved-flow.css` targeting `[data-slot="superbot-..."]` (passes `vp lint` with zero `shadcn/no-raw-colors`, `shadcn/no-arbitrary-values`, or `shadcn/no-unknown-classes` violations, and clones cleanly into `about:blank` popouts via `cloneDocumentStyles`).
- Palette: warm graphite shell `#141210`, elevated graphite surface `#1d1916`, recessed well `#100e0c`, warm hairline border `#2e2823`, primary ivory ink `#f4ede3` (contrast > 13:1 on `#141210`), muted warm stone ink `#b4a798` (contrast > 6.5:1 on `#141210`), warm amber accent `#d99b52`, active/end-talk coral red `#e04f44`. Zero cyan/teal anywhere.

---

## 5. iOS Handoff Boundaries (Next Lane, Not Edited Here)

- `apps/mobile` is intentionally untouched in this slice.
- Reusable contract shapes ready for iOS parity:
  1. `SuperbotPresenceAppearance = "orb" | "mascot"`
  2. Conversation item shape: `{ id, speakerKind: "human" | "superbot" | "thread", speakerLabel, originThreadId?, text, timestampLabel, status }`
  3. Work-thread update tile shape: `{ id, threadId, threadTitle, headline, ageLabel, statusLabel?, detailLines: ReadonlyArray<{ kind, label, detail? }> }`
  4. Project running-thread summary: `{ projectId, projectName, runningCount, threads: ReadonlyArray<SuperbotTaskOption> }`
  5. Speaker mute semantics: local playback silence only; never stops Talk or interrupts server turn.
