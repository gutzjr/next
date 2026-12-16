import * as Schema from "effect/Schema";

import { AgentdHandoffId } from "./agentd.ts";

// Automations: LibraOS Engine's schedules, from a repository's `.agentd/tasks.toml` or kept by
// Engine itself. Engine is the record; the app reads `schedule list` each time and keeps no copy.

/** Engine's rule for a schedule's name; it reaches Engine's command line only after this check. */
export const AgentdScheduleName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,39}$/),
);
export type AgentdScheduleName = typeof AgentdScheduleName.Type;

export const AgentdScheduleRun = Schema.Struct({
  handoff: Schema.NullOr(AgentdHandoffId),
  /** The run's task state, or why it was skipped (`skipped_missed`, …), in Engine's words. */
  state: Schema.NullOr(Schema.String),
  /** RFC 3339. */
  at: Schema.NullOr(Schema.String),
});
export type AgentdScheduleRun = typeof AgentdScheduleRun.Type;

export const AgentdScheduleSource = Schema.Literals(["file", "engine"]);

export const AgentdSchedule = Schema.Struct({
  name: AgentdScheduleName,
  /** `file`: a `[schedules.NAME]` table, edited in the repository; `engine`: kept by Engine. */
  source: AgentdScheduleSource,
  where: Schema.Literals(["local", "cloud"]),
  /** Engine's word: `enabled`, `disabled`, `paused_by_budget`, … */
  state: Schema.String,
  enabled: Schema.Boolean,
  cron: Schema.NullOr(Schema.String),
  timezone: Schema.NullOr(Schema.String),
  /** RFC 3339. */
  nextDue: Schema.NullOr(Schema.String),
  lastRun: Schema.NullOr(AgentdScheduleRun),
  /** `cloud` once the Job API starts its runs; until then this computer starts each one. */
  clock: Schema.Literals(["local", "cloud"]),
  owner: Schema.NullOr(Schema.String),
  goal: Schema.NullOr(Schema.String),
  /** A file schedule's checkout, which Engine's commands on it name. */
  repo: Schema.NullOr(Schema.String),
  /** Why its runs are skipped, in Engine's words. */
  problem: Schema.NullOr(Schema.String),
});
export type AgentdSchedule = typeof AgentdSchedule.Type;

export const AgentdSchedules = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("listed"),
    schedules: Schema.Array(AgentdSchedule),
  }),
  /** An Engine without `schedule list`. */
  Schema.Struct({ state: Schema.Literal("engine-too-old") }),
  Schema.Struct({ state: Schema.Literal("failed"), message: Schema.String }),
  /** A LibraOS Next server older than Automations; the client says so, no server sends it. */
  Schema.Struct({ state: Schema.Literal("unsupported") }),
]);
export type AgentdSchedules = typeof AgentdSchedules.Type;

/**
 * Disable only: turning an automation on, running or removing one is done at a terminal for now,
 * where Engine shows the definition it would run.
 */
export const AgentdScheduleAction = Schema.Literal("disable");
export type AgentdScheduleAction = typeof AgentdScheduleAction.Type;

export const AgentdScheduleActionInput = Schema.Struct({
  name: AgentdScheduleName,
  action: AgentdScheduleAction,
  /** A file schedule's checkout, as the list gave it; an Engine schedule has none. */
  repo: Schema.optionalKey(Schema.String),
  /** Which schedule, when a task file and Engine both have the name. */
  source: Schema.optionalKey(AgentdScheduleSource),
});
export type AgentdScheduleActionInput = typeof AgentdScheduleActionInput.Type;

export const AgentdScheduleActionResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("done"),
    nextDue: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String }),
]);
export type AgentdScheduleActionResult = typeof AgentdScheduleActionResult.Type;
