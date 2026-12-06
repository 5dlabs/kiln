import { describe, expect, it } from "@effect/vitest";

import {
  buildNowMap,
  formatAsOf,
  NOW_FRAME_MAX_BYTES,
  NOW_MAP_MAX_AGE_MS,
  NOW_MAP_TEXT_MAX_CHARS,
  type NowMapInputs,
  type NowMapTask,
} from "./NowMap.ts";

const NOW = Date.UTC(2026, 11, 5, 15, 30, 0);
const minutesAgo = (minutes: number) => NOW - minutes * 60_000;

const task = (id: string, overrides: Partial<NowMapTask> = {}): NowMapTask => ({
  threadId: `thread-${id}`,
  title: `Task ${id}`,
  status: "running",
  progressLabel: "Running",
  runId: `run-${id}`,
  updatedAtMs: minutesAgo(1),
  open: true,
  ...overrides,
});

const where = {
  environment: "Studio Mac",
  project: "t3code",
  thread: "Superbot",
  branch: "main",
  worktree: null,
};
const who = {
  superbot: { provider: "antigravity", model: "gemini-4-neon" },
  workers: [],
};
const sectionNames = (map: ReturnType<typeof buildNowMap>) =>
  map.sections.map((section) => section.name);

const frameBytes = (payload: ReturnType<typeof buildNowMap>) =>
  new TextEncoder().encode(
    JSON.stringify({ type: "now", version: 999_999, builtAt: NOW, ...payload }) + "\n",
  ).length;

describe("buildNowMap", () => {
  it("stamps every section, omits empty ones, and strips voice markers and briefs", () => {
    const map = buildNowMap(
      {
        where,
        who,
        capabilities: { items: [], asOfMs: minutesAgo(30) },
        tasks: [],
        conversation: [
          {
            role: "user",
            text: "<voice_turn_instructions>\nbe brief\n</voice_turn_instructions>\n\n[voice] Is the build green?",
            atMs: minutesAgo(2),
          },
          { role: "assistant", text: "Yes, it passed.", atMs: minutesAgo(1) },
        ],
      },
      NOW,
    );
    expect(map.sections.map((section) => section.name)).toEqual(["where", "who", "conversation"]);
    expect(map.sections.find((section) => section.name === "conversation")?.asOf).toBe(
      minutesAgo(1),
    );
    for (const section of map.sections) {
      expect(map.text).toContain(`## ${section.name} (as of ${formatAsOf(section.asOf)})`);
    }
    expect(map.text).not.toContain("## capabilities");
    expect(map.text).not.toContain("## work");
    expect(map.text).toContain(`- [${formatAsOf(minutesAgo(2))}] user: Is the build green?`);
    expect(map.text).not.toContain("instructions");
    expect(map.text).not.toContain("[voice]");
  });

  it("drops expired facts but keeps where, who and open tasks however old", () => {
    const stale: NowMapInputs = {
      where,
      who,
      problem: { topic: "Login bug", state: "done", asOfMs: minutesAgo(600) },
      tasks: [task("old-done", { open: false, status: "completed", updatedAtMs: minutesAgo(600) })],
      conversation: [{ role: "user", text: "stale", atMs: minutesAgo(600) }],
    };
    const onlyStale = buildNowMap(stale, NOW);
    expect(sectionNames(onlyStale)).toEqual(["where", "who"]);
    expect(onlyStale.sections.every((section) => section.asOf === NOW)).toBe(true);
    expect(onlyStale.where).toEqual(where);
    expect(onlyStale.who).toEqual(who);

    const map = buildNowMap(
      {
        where,
        who,
        problem: {
          topic: "Login bug",
          state: "done",
          asOfMs: NOW - NOW_MAP_MAX_AGE_MS.problem - 1,
        },
        tasks: [
          task("old-open", { updatedAtMs: minutesAgo(120) }),
          task("old-done", {
            open: false,
            status: "completed",
            updatedAtMs: NOW - NOW_MAP_MAX_AGE_MS.work - 1,
          }),
          task("recent-done", { open: false, status: "completed", updatedAtMs: minutesAgo(5) }),
        ],
        conversation: [
          { role: "user", text: "stale", atMs: NOW - NOW_MAP_MAX_AGE_MS.conversation - 1 },
        ],
      },
      NOW,
    );
    expect(map.sections.map((section) => section.name)).toEqual(["where", "who", "work"]);
    expect(map.tasks.map((entry) => entry.threadId)).toEqual([
      "thread-old-open",
      "thread-recent-done",
    ]);
    expect(map.text).not.toContain("Login bug");
    expect(map.text).not.toContain("stale");
  });

  it("lists at most 8 tasks, waiting and running ahead of finished ones", () => {
    const tasks = [
      ...Array.from({ length: 6 }, (_, index) =>
        task(`done-${index}`, {
          open: false,
          status: "completed",
          progressLabel: "Done",
          updatedAtMs: NOW - index * 1000,
        }),
      ),
      ...Array.from({ length: 4 }, (_, index) =>
        task(`run-${index}`, { updatedAtMs: minutesAgo(9) }),
      ),
      task("approval", {
        status: "waiting",
        progressLabel: "Needs approval",
        waitingOnYou: true,
        updatedAtMs: minutesAgo(9),
      }),
    ];
    const map = buildNowMap({ where, who, tasks }, NOW);
    expect(map.tasks).toHaveLength(8);
    expect(map.tasks[0]).toEqual({
      threadId: "thread-approval",
      title: "Task approval",
      status: "waiting",
      runId: "run-approval",
    });
    expect(map.tasks.slice(1, 5).every((entry) => entry.status === "running")).toBe(true);
    expect(map.tasks.slice(5).map((entry) => entry.threadId)).toEqual([
      "thread-done-0",
      "thread-done-1",
      "thread-done-2",
    ]);
    expect(map.text).toContain("Task approval: waiting on you (Needs approval)");
  });

  it("enforces the budget by dropping oldest conversation first, then finished tasks", () => {
    const filled = (word: string) => `${word} `.repeat(80);
    const crowdedInputs = (word: string): NowMapInputs => ({
      where: {
        environment: filled(word),
        project: filled(word),
        thread: filled(word),
        branch: filled(word),
        worktree: filled(word),
      },
      who: {
        superbot: { provider: word, model: word },
        workers: Array.from({ length: 4 }, (_, index) => ({
          threadId: `worker-${index}`,
          title: filled(word),
          provider: word,
          model: word,
        })),
      },
      capabilities: {
        items: Array.from({ length: 12 }, (_, index) => ({
          name: `tool_${index}`,
          purpose: filled(word),
        })),
        asOfMs: NOW,
      },
      problem: { topic: filled(word), state: "broken", error: filled(word), asOfMs: NOW },
      tasks: [
        task("open", { title: filled(word) }),
        ...Array.from({ length: 7 }, (_, index) =>
          task(`done-${index}`, {
            title: filled(word),
            open: false,
            status: "completed",
            progressLabel: "Done",
            updatedAtMs: minutesAgo(index + 1),
          }),
        ),
      ],
      conversation: Array.from({ length: 6 }, (_, index) => ({
        role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
        text: `said${index} ${filled(word)}`,
        atMs: minutesAgo(10 - index),
      })),
    });

    const crowded = buildNowMap(crowdedInputs("word"), NOW);
    expect(crowded.text.length).toBeLessThanOrEqual(NOW_MAP_TEXT_MAX_CHARS);
    expect(crowded.text).not.toContain("said0");
    expect(crowded.text).toContain("said5");
    expect(crowded.tasks).toHaveLength(8);
    expect(sectionNames(crowded).slice(0, 2)).toEqual(["where", "who"]);

    // Three-byte characters push the frame past 16 KB, so conversation empties and the oldest
    // finished tasks follow while the open task stays.
    const starved = buildNowMap(crowdedInputs("界界界界界界"), NOW);
    expect(frameBytes(starved)).toBeLessThan(NOW_FRAME_MAX_BYTES);
    expect(sectionNames(starved)).not.toContain("conversation");
    expect(sectionNames(starved).slice(0, 2)).toEqual(["where", "who"]);
    expect(starved.who.workers).toHaveLength(4);
    expect(starved.tasks[0]?.threadId).toBe("thread-open");
    expect(starved.tasks.length).toBeGreaterThan(1);
    expect(starved.tasks.length).toBeLessThan(8);
    expect(starved.tasks.map((entry) => entry.threadId)).toEqual(
      crowded.tasks.slice(0, starved.tasks.length).map((entry) => entry.threadId),
    );
  });

  it("keeps the serialized frame under 16 KB with oversized multibyte inputs", () => {
    const huge = '界🚀\n"\\'.repeat(5000);
    const map = buildNowMap(
      {
        where: {
          environment: huge,
          project: huge,
          workspaceRoot: huge,
          thread: huge,
          branch: huge,
          worktree: huge,
        },
        who: {
          superbot: { provider: huge, model: huge },
          workers: Array.from({ length: 50 }, () => ({
            threadId: huge,
            title: huge,
            provider: huge,
            model: huge,
          })),
        },
        capabilities: {
          items: Array.from({ length: 200 }, () => ({ name: huge, purpose: huge })),
          asOfMs: NOW,
        },
        problem: { topic: huge, state: "broken", error: huge, asOfMs: NOW },
        tasks: Array.from({ length: 100 }, (_, index) =>
          task(String(index), { title: huge, threadId: `thread-${index}-${"x".repeat(200)}` }),
        ),
        conversation: Array.from({ length: 100 }, (_, index) => ({
          role: "user" as const,
          text: huge,
          atMs: NOW - index,
        })),
      },
      NOW,
    );
    expect(map.text.length).toBeLessThanOrEqual(NOW_MAP_TEXT_MAX_CHARS);
    expect(map.tasks.length).toBeLessThanOrEqual(8);
    expect(frameBytes(map)).toBeLessThan(NOW_FRAME_MAX_BYTES);
    expect(map.who.workers).toHaveLength(8);
    expect(sectionNames(map).slice(0, 2)).toEqual(["where", "who"]);
  });

  it("renders the same where and who it sends as structured fields", () => {
    const workers = Array.from({ length: 10 }, (_, index) => ({
      threadId: `thread-w${index}`,
      title: `Worker ${index}`,
      provider: "claudeAgent",
      model: "claude-opus-5-5",
    }));
    const map = buildNowMap(
      {
        where: { ...where, worktree: "/code/t3code-wt", workspaceRoot: "/code/t3code" },
        who: { superbot: who.superbot, workers },
      },
      NOW,
    );
    expect(map.where).toEqual({ ...where, worktree: "/code/t3code-wt" });
    expect(map.who.workers).toEqual(workers.slice(0, 8));
    const block = (name: string) =>
      map.text
        .split("\n\n")
        .find((section) => section.startsWith(`## ${name} `))!
        .split("\n")
        .slice(1);
    expect(block("where")).toEqual([
      "- environment: Studio Mac",
      "- project: t3code (/code/t3code)",
      "- thread: Superbot",
      "- branch: main",
      "- worktree: /code/t3code-wt",
    ]);
    expect(block("who")).toEqual([
      "- superbot: antigravity/gemini-4-neon",
      ...map.who.workers.map(
        (worker) => `- worker "${worker.title}": ${worker.provider}/${worker.model}`,
      ),
    ]);
  });
});
