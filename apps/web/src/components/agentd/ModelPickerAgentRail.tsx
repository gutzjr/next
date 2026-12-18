import { Toolbar } from "@base-ui/react/toolbar";
import { isGatewayInstanceId, PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { KeyboardEvent, Ref } from "react";

import { cn } from "~/lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ProviderInstanceEntry } from "../../providerInstances";

type AgentEntry = Pick<
  ProviderInstanceEntry,
  "instanceId" | "driverKind" | "displayName" | "acpRegistryAgentId"
>;

/** The rail item an entry lists under: its agent. Each registry agent and custom endpoint is its own. */
export function modelPickerAgentKey(entry: AgentEntry): string {
  if (entry.driverKind === "acpRegistry") {
    return `acpRegistry:${entry.acpRegistryAgentId ?? entry.instanceId}`;
  }
  if (entry.driverKind === "openaiCompatible") return `instance:${entry.instanceId}`;
  return entry.driverKind;
}

function agentName(entry: AgentEntry): string {
  if (entry.driverKind === "acpRegistry" || entry.driverKind === "openaiCompatible") {
    return entry.displayName;
  }
  // A gateway source reads "Claude Code · LibraOS": the agent comes first.
  return PROVIDER_DISPLAY_NAMES[entry.driverKind] ?? entry.displayName.split(" · ")[0]!;
}

export interface ModelPickerAgent {
  readonly key: string;
  readonly name: string;
  /** Draws the agent's icon: its own sign-in when it has one, else its first gateway. */
  readonly entry: ProviderInstanceEntry;
}

/** One rail item per agent, in the order its first source is listed. */
export function modelPickerAgents(
  entries: ReadonlyArray<ProviderInstanceEntry>,
): ReadonlyArray<ModelPickerAgent> {
  const agents = new Map<string, ModelPickerAgent>();
  for (const entry of entries) {
    const key = modelPickerAgentKey(entry);
    const listed = agents.get(key);
    if (
      listed &&
      (isGatewayInstanceId(entry.instanceId) || !isGatewayInstanceId(listed.entry.instanceId))
    ) {
      continue;
    }
    agents.set(key, { key, name: agentName(entry), entry });
  }
  return [...agents.values()];
}

/**
 * The model picker's agents, one icon each. Pressing one lists that agent's models; search
 * looks through every agent at once.
 */
export function ModelPickerAgentRail({
  railRef,
  ...props
}: {
  agents: ReadonlyArray<ModelPickerAgent>;
  selectedKey: string | null;
  /** Agents none of whose sources can run a model yet; they stay pressable for their setup. */
  idleKeys: ReadonlySet<string>;
  /** Names the agent on hover, with why it cannot run yet. */
  describe: (agent: ModelPickerAgent) => string;
  onSelect: (key: string, via: "pointer" | "keyboard") => void;
  /** Right from the rail goes back to search. */
  onLeave: () => void;
  railRef?: Ref<HTMLDivElement>;
}) {
  const gt = useGT();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    props.onLeave();
  };
  return (
    <Toolbar.Root
      ref={railRef}
      orientation="vertical"
      aria-label={gt`Agents`}
      data-model-picker-agents="true"
      onKeyDown={onKeyDown}
      className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto overscroll-contain border-e border-border/70 bg-muted/50 py-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {props.agents.map((agent) => {
        const selected = agent.key === props.selectedKey;
        return (
          <SharedTooltipTrigger
            key={agent.key}
            label={props.describe(agent)}
            side="left"
            align="center"
            render={
              <Toolbar.Button
                type="button"
                aria-label={agent.name}
                aria-pressed={selected}
                data-model-picker-agent={agent.key}
                onClick={(event) =>
                  props.onSelect(agent.key, event.detail === 0 ? "keyboard" : "pointer")
                }
                className={cn(
                  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  selected && "bg-foreground/[0.1] hover:bg-foreground/[0.1]",
                  props.idleKeys.has(agent.key) && !selected && "opacity-60",
                )}
              />
            }
          >
            <ProviderInstanceIcon
              driverKind={agent.entry.driverKind}
              displayName={agent.entry.displayName}
              accentColor={agent.entry.accentColor}
              acpRegistryAgentId={agent.entry.acpRegistryAgentId}
              acpRegistryIconUrl={agent.entry.acpRegistryIconUrl}
              className="size-5"
              iconClassName="size-5"
            />
          </SharedTooltipTrigger>
        );
      })}
    </Toolbar.Root>
  );
}
