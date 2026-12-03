import { SendHorizontal } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Button } from "../../../../../ui/button";
import { cn } from "../../../lib/utils";
import {
  HALO_SESSION_COLORS,
  VoiceAgentControls,
  VoiceAgentOrb,
  type VoiceAgentProps,
  VoiceAgentStatusLabel,
  VoiceAgentTranscript,
  VoiceAgentTransportBadge,
} from "./voice-agent-shared";

export interface VoiceTranscriptItem {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly status?: "streaming" | "final" | "interrupted" | undefined;
}

export interface VoiceAgentSessionProps extends VoiceAgentProps {
  /** Reconciled live transcript items shared across docked & popped-out surfaces. */
  transcriptItems?: readonly VoiceTranscriptItem[] | undefined;
  /** Optional header slot (e.g., thread target selector or status badge). */
  headerSlot?: ReactNode | undefined;
  /** Optional selectable T3 thread progress pane rendered between the Halo orb and transcript. */
  progressSlot?: ReactNode | undefined;
  /** Optional alternate text input handler sending a message to the active thread. */
  onSendText?: ((text: string) => void | Promise<void>) | undefined;
  textInputPlaceholder?: string | undefined;
  textInputDisabled?: boolean | undefined;
}

/** beUI Pro Orb Session with Halo Orb for the standalone Voice Assistant window. */
export function VoiceAgentSession({
  title = "Superbot",
  subtitle,
  transport,
  status,
  muted = false,
  activity,
  analyser,
  colors = HALO_SESSION_COLORS,
  orbOptions,
  orb,
  surface = "card",
  showTranscript = true,
  transcript,
  transcriptItems,
  error,
  headerSlot,
  progressSlot,
  onStart,
  onEnd,
  onMutedChange,
  onInterrupt,
  onDockBack,
  onSendText,
  textInputPlaceholder = "Type a message to Superbot…",
  textInputDisabled = false,
  primaryActionRef,
  className,
}: VoiceAgentSessionProps) {
  const titleId = useId();
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !onSendText || submitting || textInputDisabled) return;
    setSubmitting(true);
    try {
      await onSendText(trimmed);
      setDraft("");
    } finally {
      setSubmitting(false);
    }
  };

  const hasTranscriptItems = (transcriptItems?.length ?? 0) > 0;

  return (
    <section
      aria-labelledby={titleId}
      data-slot="voice-agent-session"
      data-surface="popout"
      data-status={status}
      className={cn(
        "flex h-full min-h-[420px] w-full flex-col justify-between gap-3.5 p-5 text-foreground",
        surface === "card"
          ? "rounded-3xl border border-border bg-background shadow-lg"
          : "bg-background",
        className,
      )}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 id={titleId} className="truncate text-base font-semibold tracking-tight">
            {title}
          </h1>
          <VoiceAgentStatusLabel
            status={status}
            muted={muted}
            className="mt-0.5 block text-xs text-muted-foreground"
          />
          {subtitle ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground/80">{subtitle}</p>
          ) : null}
          {transport ? (
            <div className="mt-1.5 flex items-center">
              <VoiceAgentTransportBadge transport={transport} />
            </div>
          ) : null}
        </div>
        {headerSlot}
      </header>

      <div className="flex flex-col items-center justify-center py-1">
        <VoiceAgentOrb
          status={status}
          muted={muted}
          activity={activity}
          analyser={analyser}
          colors={colors}
          orbOptions={{ appearance: "halo", size: "md", ...orbOptions }}
          orb={orb}
        />
      </div>

      {progressSlot ? <div data-slot="voice-agent-progress-slot">{progressSlot}</div> : null}

      {status === "error" && error ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <p>{error}</p>
          {transport?.diagnosticSummary ? (
            <p
              data-slot="voice-agent-diagnostic"
              className="mt-1 truncate font-mono text-3xs text-destructive/80"
            >
              {transport.diagnosticSummary}
            </p>
          ) : null}
        </div>
      ) : null}

      {showTranscript ? (
        <div className="flex min-h-[104px] flex-1 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/60">
          <div className="border-b border-border/60 px-3 py-1.5 text-2xs font-medium text-muted-foreground">
            Live transcript
          </div>
          <VoiceAgentTranscript className="flex-1 space-y-2 overflow-y-auto p-3 text-xs leading-relaxed">
            {hasTranscriptItems ? (
              transcriptItems!.map((entry) => (
                <div
                  key={entry.id}
                  data-transcript-role={entry.role}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5",
                    entry.role === "user"
                      ? "ml-6 bg-primary/10 text-foreground"
                      : entry.role === "assistant"
                        ? "mr-6 bg-muted/60 text-foreground"
                        : "bg-muted/30 text-muted-foreground italic",
                  )}
                >
                  <span className="mr-1.5 font-semibold uppercase tracking-wider text-3xs text-muted-foreground">
                    {entry.role === "user"
                      ? "You"
                      : entry.role === "assistant"
                        ? "Superbot"
                        : "System"}
                  </span>
                  <span>{entry.text}</span>
                  {entry.status === "interrupted" ? (
                    <span className="ml-1.5 text-3xs text-muted-foreground">(interrupted)</span>
                  ) : null}
                </div>
              ))
            ) : transcript ? (
              <p className="text-muted-foreground">{transcript}</p>
            ) : (
              <p className="text-muted-foreground/75">
                Start talking or send a message below. Your live transcript stays synced when
                docking back.
              </p>
            )}
          </VoiceAgentTranscript>
        </div>
      ) : null}

      {onSendText ? (
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            disabled={textInputDisabled || submitting}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={textInputPlaceholder}
            aria-label="Send a text message to Superbot"
            className="h-9 flex-1 rounded-full border border-input bg-background px-3.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
          <Button
            type="submit"
            size="icon-sm-pill"
            variant="secondary"
            disabled={textInputDisabled || submitting || draft.trim().length === 0}
            aria-label="Send message"
          >
            <SendHorizontal aria-hidden="true" className="size-3.5" />
          </Button>
        </form>
      ) : null}

      <footer className="flex flex-wrap items-center justify-center gap-2 pt-1">
        <VoiceAgentControls
          status={status}
          muted={muted}
          onStart={onStart}
          onEnd={onEnd}
          onMutedChange={onMutedChange}
          onInterrupt={onInterrupt}
          onDockBack={onDockBack}
          primaryActionRef={primaryActionRef}
        />
      </footer>
    </section>
  );
}
