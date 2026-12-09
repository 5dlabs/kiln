/** Deterministic liveness for one accepted root prompt. No provider I/O occurs here. */
export class ProviderPromptWatchdog {
  #prompt:
    | {
        turnId: string;
        lastActivity: number;
        holds: Set<string>;
        interruptSent: boolean;
      }
    | undefined;

  readonly silenceMs: number;

  constructor(silenceMs: number) {
    this.silenceMs = silenceMs;
  }

  accept(turnId: string, now: number) {
    if (this.#prompt?.turnId === turnId) return;
    this.#prompt = { turnId, lastActivity: now, holds: new Set(), interruptSent: false };
  }

  progress(turnId: string, now: number) {
    const prompt = this.#prompt;
    if (prompt?.turnId !== turnId || prompt.interruptSent) return;
    prompt.lastActivity = Math.max(prompt.lastActivity, now);
  }

  hold(turnId: string, id: string, active: boolean, now: number) {
    const prompt = this.#prompt;
    if (prompt?.turnId !== turnId || prompt.interruptSent) return;
    if (active) {
      prompt.holds.add(id);
    } else if (prompt.holds.delete(id) && prompt.holds.size === 0) {
      this.progress(turnId, now);
    }
  }

  deadline(turnId: string): number | null {
    const prompt = this.#prompt;
    if (prompt?.turnId !== turnId || prompt.interruptSent || prompt.holds.size > 0) return null;
    return prompt.lastActivity + this.silenceMs;
  }

  /**
   * Consume the right to interrupt once, synchronously after the service verifies
   * actual persisted Stop, run/attempt ownership and pending work. A newer
   * progress event or a newly opened hold after the check invalidates the timer.
   */
  claim(turnId: string, expectedDeadline: number, now: number): boolean {
    const prompt = this.#prompt;
    if (!prompt || this.deadline(turnId) !== expectedDeadline || now < expectedDeadline) {
      return false;
    }
    prompt.interruptSent = true;
    return true;
  }

  finish(turnId: string) {
    if (this.#prompt?.turnId === turnId) this.#prompt = undefined;
  }
}
