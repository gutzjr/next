import { useAtomValue } from "@effect/atom-react";
import {
  automationEnableCommand,
  automationPlace,
  automationPlaceInWords,
  automationStateInWords,
  cronInWords,
  dueTimeInWords,
} from "@t3tools/client-runtime/agentd/automations";
import {
  AuthOrchestrationReadScope,
  type AgentdSchedule,
  type EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import * as Dialog from "../../components/ui/Dialog";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { agentdEnvironment } from "../../state/agentd";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import type { EngineTaskItem } from "./engineScreen";

/** Automations on the LibraOS Engine screen: Engine's schedules, turned off from the phone. */
export function EngineAutomations({
  environmentId,
  tasks,
}: {
  readonly environmentId: EnvironmentId;
  /** The screen's task list, which a last run's link opens its task from. */
  readonly tasks: ReadonlyArray<EngineTaskItem>;
}) {
  const gt = useGT();
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const list = useEnvironmentQuery(
    readDenied ? null : agentdEnvironment.schedules({ environmentId, input: {} }),
  );
  const canAct = useAtomValue(agentdEnvironment.scheduleAction.permissionAtom(environmentId));
  const send = useAtomCommand(agentdEnvironment.scheduleAction, { reportFailure: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ readonly key: string; readonly text: string } | null>(null);
  const data = list.data;

  async function disable(schedule: AgentdSchedule) {
    if (busy !== null || !schedule.enabled) return;
    const key = rowKey(schedule);
    setBusy(key);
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
    setBusy(null);
    if (!AsyncResult.isSuccess(result))
      setError({ key, text: gt`LibraOS Engine didn’t finish the command.` });
    else if (result.value.kind === "error") setError({ key, text: result.value.message });
    list.refresh();
  }

  let message: string | null = null;
  if (readDenied) message = gt`This connection can’t read LibraOS Engine.`;
  else if (data?.state === "unsupported")
    message = gt`This computer’s LibraOS Next can’t list automations yet. Update it.`;
  else if (data?.state === "engine-too-old")
    message = gt`Automations need a newer LibraOS Engine. Update LibraOS Engine.`;
  else if (data?.state === "failed") message = data.message;
  else if (data === null && list.failure !== null)
    message = gt`Couldn’t read automations from LibraOS Engine.`;
  else if (data?.state === "listed" && data.schedules.length === 0)
    message = gt`No automations yet. Add one on your computer with libraos-engine schedule.`;

  return (
    <ListSection
      title={gt`Automations`}
      footer={
        canAct ? undefined : gt`Only someone who can run tasks here can turn automations off.`
      }
    >
      {message !== null ? (
        <Text
          selectable
          accessibilityLiveRegion="polite"
          testID="engine-automations-message"
          className="p-4 text-base text-foreground-muted"
        >
          {message}
        </Text>
      ) : data?.state !== "listed" ? (
        <View className="items-center py-4">
          <AppActivityIndicator />
        </View>
      ) : (
        data.schedules.map((schedule) => (
          <AutomationRow
            key={rowKey(schedule)}
            schedule={schedule}
            canAct={canAct}
            busy={busy === rowKey(schedule)}
            disabled={busy !== null}
            error={error?.key === rowKey(schedule) ? error.text : null}
            onDisable={() => void disable(schedule)}
            onOpenTask={(id) => {
              const task = tasks.find((candidate) => candidate.id === id);
              Dialog.alert(task?.title ?? id, task ? `${task.detail}\n${id}` : id);
            }}
          />
        ))
      )}
    </ListSection>
  );
}

function rowKey(schedule: AgentdSchedule) {
  return `${schedule.source}:${schedule.repo ?? ""}:${schedule.name}`;
}

function AutomationRow(props: {
  readonly schedule: AgentdSchedule;
  readonly canAct: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onDisable: () => void;
  readonly onOpenTask: (id: string) => void;
}) {
  const { schedule } = props;
  const lastRun = schedule.lastRun;
  const gt = useGT();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const place = automationPlaceInWords(automationPlace(schedule.where, schedule.clock), resolve);
  const lines = [
    schedule.goal,
    schedule.cron ? cronInWords(schedule.cron, resolve, locale) : null,
    `${place.label}: ${place.detail}`,
    schedule.enabled && schedule.nextDue
      ? gt`Next: ${{ time: dueTimeInWords(schedule.nextDue, locale, resolve) }}`
      : null,
    lastRun === null
      ? null
      : gt`Last run: ${{ state: lastRun.state ?? "" }} · ${{ time: lastRun.at === null ? "" : dueTimeInWords(lastRun.at, locale, resolve) }}`,
    schedule.source === "file" ? gt`From .agentd/tasks.toml: change it in that file.` : null,
  ].filter((line) => line !== null && line !== "");
  return (
    <View testID={`engine-automation-${schedule.name}`}>
      <ListRowLayout
        label={schedule.name}
        description={automationStateInWords(schedule.state, resolve)}
      />
      <View className="gap-1 px-4 pb-3">
        {lines.map((line) => (
          <Text key={line} selectable className="text-sm text-foreground-muted">
            {line}
          </Text>
        ))}
        {schedule.problem === null ? null : (
          <Text selectable className="text-sm text-danger-foreground">
            {schedule.problem}
          </Text>
        )}
        {schedule.enabled ? null : (
          <View testID={`engine-automation-enable-${schedule.name}`}>
            <Text selectable className="text-sm text-foreground-muted">
              {gt`Turn it on in a terminal on your computer:`}
            </Text>
            <Text selectable className="font-mono text-sm text-foreground">
              {automationEnableCommand(schedule)}
            </Text>
          </View>
        )}
        {props.error === null ? null : (
          <Text selectable accessibilityRole="alert" className="text-sm text-danger-foreground">
            {props.error}
          </Text>
        )}
      </View>
      {lastRun?.handoff ? (
        <ListActionRow
          icon="arrow.up.right"
          label={gt`Open its task`}
          testID={`engine-automation-task-${schedule.name}`}
          onPress={() => props.onOpenTask(lastRun.handoff ?? "")}
        />
      ) : null}
      {props.canAct && schedule.enabled ? (
        <ListActionRow
          icon="pause.fill"
          label={gt({ context: "verb: turn an automation off" })`Disable`}
          loading={props.busy}
          disabled={props.disabled}
          onPress={props.onDisable}
        />
      ) : null}
    </View>
  );
}
