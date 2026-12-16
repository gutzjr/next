import {
  automationPlace,
  automationPlaceInWords,
  cronInWords,
  dueTimeInWords,
} from "@t3tools/client-runtime/agentd/automations";
import type { AgentdSchedule, EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { agentdEnvironment } from "~/lib/agentdState";
import { useAtomCommand } from "~/state/use-atom-command";

/** When an automation runs: the cron in words at its own zone, and its next times here. */
export function AutomationWhen({
  cron,
  timezone,
  next,
}: {
  readonly cron: string | null | undefined;
  readonly timezone: string | null | undefined;
  readonly next: ReadonlyArray<string>;
}) {
  const resolve = useMessages();
  const locale = useLocale();
  return (
    <div className="space-y-0.5">
      {cron ? (
        <p>
          {cronInWords(cron, resolve, locale)}
          {timezone ? <span className="text-muted-foreground"> · {timezone}</span> : null}
        </p>
      ) : null}
      {next.length > 0 ? (
        <p className="text-muted-foreground">
          <T>Next:</T> {next.map((at) => dueTimeInWords(at, locale, resolve)).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

/** Where it runs, worded by Engine's `clock` for a cloud automation. */
export function AutomationWhere({
  where,
  clock,
}: {
  readonly where: "local" | "cloud" | undefined;
  readonly clock: "local" | "cloud" | undefined;
}) {
  const resolve = useMessages();
  const words = automationPlaceInWords(automationPlace(where, clock), resolve);
  return (
    <p>
      <span className="font-medium">{words.label}</span>
      <span className="text-muted-foreground">: {words.detail}</span>
    </p>
  );
}

/** Disable only: turning an automation on is done at a terminal, where Engine shows what it runs. */
export function useScheduleDisable(environmentId: EnvironmentId, refresh: () => void) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.scheduleAction.permissionAtom(environmentId));
  const send = useAtomCommand(agentdEnvironment.scheduleAction, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disable = async (schedule: Pick<AgentdSchedule, "name" | "repo" | "source">) => {
    setPending(true);
    setError(null);
    const result = await send({
      environmentId,
      input: {
        name: schedule.name,
        action: "disable",
        source: schedule.source,
        ...(schedule.repo === null ? {} : { repo: schedule.repo }),
      },
    });
    setPending(false);
    refresh();
    if (result._tag !== "Success") {
      const cause = AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null;
      setError(cause instanceof Error ? cause.message : gt`LibraOS Engine didn’t finish that.`);
      return;
    }
    if (result.value.kind === "error") setError(result.value.message);
  };
  return { allowed, pending, error, disable };
}
