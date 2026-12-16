import {
  automationEnableCommand,
  automationStateInWords,
} from "@t3tools/client-runtime/agentd/automations";
import type { AgentdSchedule, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdSchedules } from "~/lib/agentdState";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { Button } from "../ui/button";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { AgentdLoading, AgentdReadError, AgentdTimestamp } from "./AgentdPageReads";
import { AutomationWhen, AutomationWhere, useScheduleDisable } from "./AutomationParts";
import { agentdTaskAnchor } from "./backgroundTasks.logic";
import { useAgentdState } from "./WorkerReadiness";

/** Settings → Automations: Engine's schedules, read from `schedule list` each time. */
export function AutomationsSettings() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const { state } = useAgentdState(environmentId);
  const engineHere = state !== "not-set-up" && state !== "not-installed";
  const list = useAgentdSchedules(engineHere ? environmentId : null);
  const data = list.data;

  let body;
  if (environmentId === null) body = <AgentdLoading />;
  else if (!engineHere) {
    body = (
      <p className="text-muted-foreground">
        <T>
          LibraOS Engine isn’t set up here. Set it up in{" "}
          <Link to="/settings/workers" className="underline">
            Settings → Workers
          </Link>
          .
        </T>
      </p>
    );
  } else if (data === null) {
    body = list.error === null ? <AgentdLoading /> : <AgentdReadError error={list.error} />;
  } else if (data.state === "unsupported") {
    body = (
      <p className="text-muted-foreground">
        <T>This LibraOS Next server can’t list automations yet. Update it.</T>
      </p>
    );
  } else if (data.state === "engine-too-old") {
    body = (
      <p className="text-muted-foreground" data-automations-newer-engine="">
        <T>Automations need a newer LibraOS Engine. Update LibraOS Engine.</T>
      </p>
    );
  } else if (data.state === "failed") {
    body = <AgentdReadError error={data.message} />;
  } else {
    body = (
      <div className="space-y-3">
        <ChangeNotAllowed environmentId={environmentId} />
        {data.schedules.length === 0 ? (
          <p className="text-muted-foreground">
            <T>
              No automations yet. Add one with <code>libraos-engine schedule</code> in a terminal,
              or as a <code>[schedules.NAME]</code> table in a repository’s{" "}
              <code>.agentd/tasks.toml</code>.
            </T>
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {data.schedules.map((schedule) => (
              <AutomationRow
                key={`${environmentId}:${schedule.source}:${schedule.repo ?? ""}:${schedule.name}`}
                environmentId={environmentId}
                schedule={schedule}
                refresh={list.refresh}
              />
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="automations"
        title={gt`Automations`}
        description={
          <T>
            Tasks LibraOS Engine starts on a schedule. You can turn one off here; turning one on is
            done in a terminal.
          </T>
        }
      >
        <div className="px-3 py-3 text-sm sm:px-4">{body}</div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function ChangeNotAllowed({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useAtomValue(agentdEnvironment.scheduleAction.permissionAtom(environmentId));
  if (allowed) return null;
  return (
    <p className="text-xs text-muted-foreground">
      <T>Only someone who can run tasks here can turn automations off.</T>
    </p>
  );
}

// Longer than this, a goal shows its first lines with a way to read the rest.
const LONG_GOAL = 200;

function AutomationRow({
  environmentId,
  schedule,
  refresh,
}: {
  readonly environmentId: EnvironmentId;
  readonly schedule: AgentdSchedule;
  readonly refresh: () => void;
}) {
  const resolve = useMessages();
  const action = useScheduleDisable(environmentId, refresh);
  const [goalOpen, setGoalOpen] = useState(false);
  const fromFile = schedule.source === "file";
  const lastRun = schedule.lastRun;
  const goal = schedule.goal;
  const longGoal = goal !== null && (goal.length > LONG_GOAL || goal.split("\n").length > 2);

  return (
    <li
      className="space-y-1.5 py-3 first:pt-0 last:pb-0"
      data-agentd-schedule={schedule.name}
      aria-label={schedule.name}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="font-mono font-medium">{schedule.name}</p>
        <p className="text-xs text-muted-foreground">
          {automationStateInWords(schedule.state, resolve)}
        </p>
      </div>
      {goal ? (
        <div>
          <p
            className={`wrap-anywhere whitespace-pre-wrap ${longGoal && !goalOpen ? "line-clamp-2" : ""}`}
            data-automation-goal=""
          >
            {goal}
          </p>
          {longGoal ? (
            <button
              type="button"
              className="text-xs text-muted-foreground underline"
              aria-expanded={goalOpen}
              onClick={() => setGoalOpen((open) => !open)}
            >
              {goalOpen ? <T>Show less</T> : <T>Show the whole goal</T>}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-0.5 text-xs">
        <AutomationWhen
          cron={schedule.cron}
          timezone={schedule.timezone}
          next={schedule.enabled && schedule.nextDue ? [schedule.nextDue] : []}
        />
        <AutomationWhere where={schedule.where} clock={schedule.clock} />
        {lastRun ? (
          <p className="text-muted-foreground">
            <T>Last run:</T> {lastRun.state} · <AgentdTimestamp value={lastRun.at} />
            {lastRun.handoff ? (
              <>
                {" · "}
                <Link to="/agentd" hash={agentdTaskAnchor(lastRun.handoff)} className="underline">
                  <T>Open its task</T>
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        {fromFile ? (
          <p className="text-muted-foreground">
            {schedule.repo ? (
              <T>
                From <span className="font-mono">.agentd/tasks.toml</span> in{" "}
                <span className="font-mono">
                  <Var>{schedule.repo}</Var>
                </span>
                : change or remove it in that file.
              </T>
            ) : (
              <T>
                From <span className="font-mono">.agentd/tasks.toml</span>: change or remove it in
                that file.
              </T>
            )}
          </p>
        ) : null}
        {schedule.problem ? (
          <p className="wrap-anywhere text-destructive-foreground">{schedule.problem}</p>
        ) : null}
        {schedule.enabled ? null : (
          <p className="text-muted-foreground" data-automation-enable-command="">
            <T>Turn it on in a terminal:</T>{" "}
            <code className="wrap-anywhere select-all font-mono text-foreground">
              {automationEnableCommand(schedule)}
            </code>
          </p>
        )}
      </div>
      {action.allowed && schedule.enabled ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={action.pending}
            onClick={() => void action.disable(schedule)}
          >
            {action.pending ? <T>Disabling…</T> : <T>Disable</T>}
          </Button>
        </div>
      ) : null}
      {action.error ? (
        <p role="alert" className="wrap-anywhere text-xs text-destructive-foreground">
          {action.error}
        </p>
      ) : null}
    </li>
  );
}
