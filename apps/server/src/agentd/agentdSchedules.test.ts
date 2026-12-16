import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeSchedules, scheduleActionOf, scheduleOf, schedulesOf } from "./agentdSchedules.ts";

const ok = (stdout: string, stderr = "", code: number | null = 0) => ({ stdout, stderr, code });

// The fields libraos/core#1999 gives each schedule in `schedule list --json`.
const ENGINE_ROW = {
  schedule: "engine:deps-weekly",
  dir: null,
  digest: "3f2a9c0d1e4b",
  created_by: "claude-a0c111e1d3",
  enable: "libraos-engine schedule enable deps-weekly --source engine --digest 3f2a9c0d1e4b",
  name: "deps-weekly",
  source: "engine",
  where: "cloud",
  state: "disabled",
  cron: "0 9 * * 1-5",
  timezone: "Europe/Berlin",
  next_due: "2026-12-15T08:00:00Z",
  last_run: { handoff: "hof-c357b80b83", state: "done", at: "2026-12-14T08:00:00Z" },
  clock: "local",
  owner: "ana",
  goal: "Update the dependencies",
};

// Today's `schedule list` row for a file schedule an owner enabled.
const FILE_ROW = {
  schedule: "/home/ana/app#nightly",
  name: "nightly",
  dir: "/home/ana/app",
  enabled: true,
  enabled_by: "ana",
  next_run: "2026-12-15T02:00:00Z",
  definition: { name: "nightly", cron: "0 2 * * *", timezone: "UTC", goal: "Run the slow tests" },
  runs: [
    {
      handoff: "hof-2a96c88e69",
      status: "offered",
      handoff_state: "claimed",
      scheduled_for: "2026-12-14T02:00:00Z",
    },
  ],
};

describe("schedulesOf", () => {
  it("reads Engine-kept schedules in the new contract", () => {
    const listed = schedulesOf(ok(JSON.stringify({ schedules: [ENGINE_ROW] })));
    expect(listed).toEqual({
      state: "listed",
      schedules: [
        {
          name: "deps-weekly",
          source: "engine",
          where: "cloud",
          state: "disabled",
          enabled: false,
          cron: "0 9 * * 1-5",
          timezone: "Europe/Berlin",
          nextDue: "2026-12-15T08:00:00Z",
          lastRun: { handoff: "hof-c357b80b83", state: "done", at: "2026-12-14T08:00:00Z" },
          clock: "local",
          owner: "ana",
          goal: "Update the dependencies",
          repo: null,
          problem: null,
        },
      ],
    });
  });

  it("reads today's file schedules", () => {
    const listed = schedulesOf(ok(JSON.stringify({ schedules: [FILE_ROW] }, null, 1)));
    expect(listed).toMatchObject({
      state: "listed",
      schedules: [
        {
          name: "nightly",
          source: "file",
          where: "local",
          state: "enabled",
          enabled: true,
          cron: "0 2 * * *",
          nextDue: "2026-12-15T02:00:00Z",
          lastRun: { handoff: "hof-2a96c88e69", state: "claimed", at: "2026-12-14T02:00:00Z" },
          clock: "local",
          owner: "ana",
          goal: "Run the slow tests",
          repo: "/home/ana/app",
        },
      ],
    });
  });

  it("reads a never-enabled file schedule as Engine b87f3ea2 lists it", () => {
    const row = {
      clock: "local",
      cron: "0 3 * * 1-5",
      definition: { name: "nightly-deps", cron: "0 3 * * 1-5", timezone: "Europe/Berlin" },
      dir: "/home/ana/app",
      enable: "agentd schedule enable nightly-deps --repo /home/ana/app",
      enabled: false,
      last_run: null,
      name: "nightly-deps",
      next_due: null,
      owner: null,
      runs: [],
      schedule: "/home/ana/app#nightly-deps",
      source: "file",
      state: "disabled",
      timezone: "Europe/Berlin",
      where: "local",
    };
    const list = { schedules: [row], skip_reasons: ["skipped_missed", "skipped_policy"] };
    expect(schedulesOf(ok(JSON.stringify(list, null, 1)))).toMatchObject({
      state: "listed",
      schedules: [
        {
          name: "nightly-deps",
          source: "file",
          state: "disabled",
          enabled: false,
          nextDue: null,
          lastRun: null,
          owner: null,
          repo: "/home/ana/app",
        },
      ],
    });
  });

  it("drops a row whose name Engine's rule refuses, and says why a list failed", () => {
    expect(scheduleOf({ ...ENGINE_ROW, name: "--repo" })).toBeNull();
    expect(scheduleOf({ ...ENGINE_ROW, last_run: { handoff: "rm -rf" } })?.lastRun?.handoff).toBe(
      null,
    );
    expect(schedulesOf(ok("", "error: the ledger is locked\n", 1))).toEqual({
      state: "failed",
      message: "the ledger is locked",
    });
    expect(
      schedulesOf(ok(`warning: ledger migrated\n${JSON.stringify({ schedules: [ENGINE_ROW] })}\n`)),
    ).toMatchObject({ state: "listed", schedules: [{ name: "deps-weekly" }] });
    expect(schedulesOf(ok(`note: 1 schedule\n${JSON.stringify([ENGINE_ROW])}\n`))).toMatchObject({
      state: "listed",
      schedules: [{ name: "deps-weekly" }],
    });
    expect(schedulesOf(ok("", "", null))).toEqual({
      state: "failed",
      message: "LibraOS Engine couldn’t list your automations.",
    });
  });
});

describe("scheduleActionOf", () => {
  it("passes on Engine's refusal and next due time", () => {
    expect(scheduleActionOf(ok(JSON.stringify({ next_run: "2026-12-15T08:00:00Z" })))).toEqual({
      kind: "done",
      nextDue: "2026-12-15T08:00:00Z",
    });
    expect(
      scheduleActionOf(
        ok(`warning: ledger migrated\n${JSON.stringify({ next_due: "2026-12-16T08:00:00Z" })}`),
      ),
    ).toEqual({ kind: "done", nextDue: "2026-12-16T08:00:00Z" });
    expect(
      scheduleActionOf(
        ok("", "error: libraos-engine schedule enable is a person's: refused to an agent\n", 1),
      ),
    ).toEqual({
      kind: "error",
      message: "libraos-engine schedule enable is a person's: refused to an agent",
    });
    expect(scheduleActionOf(ok("", 'unknown subcommand "remove"\nusage: …', 1))).toEqual({
      kind: "error",
      message: "This LibraOS Engine can’t turn off an automation. Update LibraOS Engine.",
    });
  });
});

describe("makeSchedules", () => {
  const runner = (
    calls: Array<ReadonlyArray<string>>,
    answer: (args: ReadonlyArray<string>) => {
      stdout: string;
      stderr: string;
      code: number | null;
    },
  ) =>
    makeSchedules({
      binary: Effect.succeed("/opt/engine"),
      runProcess: (input) => {
        calls.push(input.args);
        return Effect.succeed({
          ...answer(input.args),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        } as never);
      },
    });

  it.effect("disables by name and source, and refuses every other action", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, () => ok("{}"));
      const disabled = yield* schedules.act({
        name: "nightly",
        action: "disable",
        repo: "/home/ana/app",
        source: "file",
      });
      const refused = [];
      for (const action of ["enable", "run", "remove", "add"])
        refused.push(
          yield* schedules.act({ name: "deps-weekly", action, source: "engine" } as never),
        );
      const relative = yield* schedules.act({ name: "nightly", action: "disable", repo: "app" });
      expect(disabled).toEqual({ kind: "done", nextDue: null });
      expect(calls).toEqual([
        ["schedule", "disable", "nightly", "--repo", "/home/ana/app", "--source", "file"],
      ]);
      for (const result of refused) expect(result.kind).toBe("error");
      expect(relative).toEqual({ kind: "error", message: "not an absolute path" });
    }),
  );

  it.effect("shows Engine's refusal of a Disable", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, () => ok("", "error: the ledger is locked\n", 1));
      const done = yield* schedules.act({
        name: "deps-weekly",
        action: "disable",
        source: "engine",
      });
      expect(done).toEqual({ kind: "error", message: "the ledger is locked" });
      expect(calls).toHaveLength(1);
    }),
  );

  it.effect("acts on a file schedule without --source on an Engine before it", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) =>
        args.includes("--source")
          ? ok("", "error: flag provided but not defined: -source\nusage: …", 1)
          : ok("{}"),
      );
      const done = yield* schedules.act({
        name: "nightly",
        action: "disable",
        repo: "/home/ana/app",
        source: "file",
      });
      expect(done.kind).toBe("done");
      expect(calls).toEqual([
        ["schedule", "disable", "nightly", "--repo", "/home/ana/app", "--source", "file"],
        ["schedule", "disable", "nightly", "--repo", "/home/ana/app"],
      ]);
    }),
  );

  it.effect("never retries an Engine schedule's action unscoped", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) =>
        args.includes("--source")
          ? ok("", "error: flag provided but not defined: -source\nusage: …", 1)
          : ok("{}"),
      );
      const done = yield* schedules.act({ name: "nightly", action: "disable", source: "engine" });
      expect(done.kind).toBe("error");
      expect(calls).toEqual([["schedule", "disable", "nightly", "--source", "engine"]]);
    }),
  );

  it.effect("lists without --json on an Engine before it", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) =>
        args.includes("--json")
          ? ok("", "error: flag provided but not defined: -json\nusage: …", 1)
          : ok(JSON.stringify({ schedules: [FILE_ROW] }, null, 1)),
      );
      const listed = yield* schedules.list();
      expect(listed).toMatchObject({ state: "listed", schedules: [{ name: "nightly" }] });
      expect(calls).toEqual([
        ["schedule", "list", "--json"],
        ["schedule", "list"],
      ]);
    }),
  );

  it.effect("says an Engine without schedule list is too old", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, () =>
        ok("", 'error: unknown subcommand "schedule"\nusage: …', 2),
      );
      expect(yield* schedules.list()).toEqual({ state: "engine-too-old" });
    }),
  );
});
