import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  WatchedThreadPhase,
  WatchedThreadProgress,
} from "@t3tools/client-runtime/voice-conversation";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { ChevronDown, Eye, X } from "lucide-react";
import { cn } from "./beui/lib/utils";

function encodeThreadKey(ref: Pick<ScopedThreadRef, "environmentId" | "threadId">): string {
  return `${ref.environmentId}::${ref.threadId}`;
}

function phaseBadgeClass(phase: WatchedThreadPhase): string {
  switch (phase) {
    case "waiting":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400";
    case "running":
    case "starting":
    case "queued":
      return "bg-sky-500/15 text-sky-600 dark:text-sky-400";
    case "failed":
      return "bg-destructive/15 text-destructive";
    case "completed":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
    case "idle":
      return "bg-muted text-muted-foreground";
  }
}

function optionStatusPrefix(thread: EnvironmentThreadShell): string {
  const status = thread.runtime?.status ?? thread.latestRun?.status ?? "idle";
  if (thread.hasPendingApprovals || thread.hasPendingUserInput || status === "waiting") {
    return "[Needs input] ";
  }
  if (status === "running") return "[Running] ";
  if (status === "starting" || status === "preparing") return "[Starting] ";
  if (status === "queued") return "[Queued] ";
  return "";
}

function isThreadLive(thread: EnvironmentThreadShell): boolean {
  const status = thread.runtime?.status ?? thread.latestRun?.status ?? "idle";
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    status === "waiting" ||
    status === "running" ||
    status === "starting" ||
    status === "preparing" ||
    status === "queued"
  );
}

export interface SuperbotWatchedThreadPaneProps {
  readonly watchableThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly watchedThread: EnvironmentThreadShell | null;
  readonly progress: WatchedThreadProgress | null;
  readonly onSelectThread: (ref: ScopedThreadRef | null) => void;
  readonly className?: string | undefined;
}

/**
 * Selectable T3 thread progress pane rendered inside Superbot.
 * Uses a styled native <select> so interaction works reliably inside same-realm popout windows
 * without cross-document portal issues. Selecting a thread displays its live progress and sets
 * Superbot's active implicit context without interrupting the live voice session.
 */
export function SuperbotWatchedThreadPane({
  watchableThreads,
  watchedThread,
  progress,
  onSelectThread,
  className,
}: SuperbotWatchedThreadPaneProps) {
  const selectedValue = watchedThread
    ? encodeThreadKey({ environmentId: watchedThread.environmentId, threadId: watchedThread.id })
    : "";
  const activeThreads = watchableThreads.filter(isThreadLive);

  return (
    <div
      data-slot="superbot-watched-thread-pane"
      data-watching={watchedThread ? watchedThread.id : "none"}
      className={cn(
        "overflow-hidden rounded-2xl border border-border/70 bg-card/60 text-foreground",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-2xs font-medium text-muted-foreground">
          <Eye aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">Thread progress</span>
        </div>
        <div className="relative flex min-w-0 max-w-[220px] flex-1 items-center justify-end">
          <select
            aria-label="Watch Lens-Rig thread"
            value={selectedValue}
            onChange={(event) => {
              const value = event.target.value;
              if (!value) {
                onSelectThread(null);
                return;
              }
              const match = watchableThreads.find(
                (thread) =>
                  encodeThreadKey({
                    environmentId: thread.environmentId,
                    threadId: thread.id,
                  }) === value,
              );
              onSelectThread(
                match ? { environmentId: match.environmentId, threadId: match.id } : null,
              );
            }}
            className="h-6 w-full appearance-none truncate rounded-full border border-border/80 bg-background/80 pr-6 pl-2.5 text-2xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">All threads (no focus)</option>
            {watchableThreads.map((thread) => {
              const value = encodeThreadKey({
                environmentId: thread.environmentId,
                threadId: thread.id,
              });
              const title = thread.title.trim() || "Untitled thread";
              return (
                <option key={value} value={value}>
                  {`${optionStatusPrefix(thread)}${title}`}
                </option>
              );
            })}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute right-2 size-3 text-muted-foreground"
          />
        </div>
      </div>

      {watchedThread && progress ? (
        <div className="space-y-1.5 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-xs font-medium text-foreground">
              {watchedThread.title.trim() || "Untitled thread"}
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              <span
                data-slot="superbot-watched-phase"
                data-phase={progress.phase}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-3xs font-medium",
                  phaseBadgeClass(progress.phase),
                )}
              >
                {progress.phase === "running" || progress.phase === "starting" ? (
                  <span
                    aria-hidden="true"
                    className="size-1.5 animate-pulse rounded-full bg-current"
                  />
                ) : null}
                {progress.phaseLabel}
              </span>
              <button
                type="button"
                onClick={() => onSelectThread(null)}
                aria-label="Stop watching thread"
                title="Stop watching thread"
                className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </div>
          </div>

          <p
            data-slot="superbot-watched-headline"
            className="line-clamp-2 text-xs leading-snug text-muted-foreground"
          >
            {progress.headline}
          </p>

          <div className="flex items-center justify-between gap-2 pt-0.5 text-3xs text-muted-foreground/80">
            <span className="truncate">
              Active context for Lens-Rig
              {progress.queuedCount > 0 ? ` · ${progress.queuedCount} queued` : ""}
            </span>
            <span className="shrink-0">
              {progress.providerLabel}
              {progress.updatedLabel ? ` · ${progress.updatedLabel}` : ""}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-2 px-3 py-2">
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {watchableThreads.length === 0
              ? "No other threads yet. Lens-Rig has full workspace context."
              : activeThreads.length > 0
                ? `${activeThreads.length} active ${activeThreads.length === 1 ? "thread" : "threads"} · Pick one to watch progress and focus Lens-Rig.`
                : `${watchableThreads.length} ${watchableThreads.length === 1 ? "thread" : "threads"} available · Pick one to watch progress and focus Lens-Rig.`}
          </p>
          {activeThreads.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {activeThreads.slice(0, 2).map((thread) => {
                const key = encodeThreadKey({
                  environmentId: thread.environmentId,
                  threadId: thread.id,
                });
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      onSelectThread({
                        environmentId: thread.environmentId,
                        threadId: thread.id,
                      })
                    }
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-background/80 px-2.5 py-0.5 text-3xs font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-sky-500"
                    />
                    <span className="truncate">{thread.title.trim() || "Untitled thread"}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
