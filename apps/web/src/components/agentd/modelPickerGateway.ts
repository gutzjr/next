import { customGatewayIdOfInstance, isLibraosGatewayInstanceId } from "@t3tools/contracts";

/** The provider id a gateway's opencode and Pi put in front of its model ids (gatewaySetup.ts). */
function gatewayProviderId(instanceId: string): string | null {
  if (isLibraosGatewayInstanceId(instanceId)) return "libraos";
  const gatewayId = customGatewayIdOfInstance(instanceId);
  return gatewayId === null ? null : `gw_${gatewayId}`;
}

// The LibraOS Gateway's Claude Code and Codex also list their own maker's models by bare name.
const OWN_MAKER: Readonly<Record<string, string>> = { claudeAgent: "anthropic", codex: "openai" };

/**
 * One gateway model whichever agent lists it: Claude Code lists `claude-opus-5-5` and
 * `anthropic/claude-opus-5-5`, Codex the latter, opencode and Pi `libraos/anthropic/claude-opus-5-5`.
 */
export function gatewayModelName(
  model: {
    readonly instanceId: string;
    readonly driverKind: string;
    readonly slug: string;
    readonly subProvider?: string | undefined;
  },
  gatewayName: string | null,
): { readonly maker: string | null; readonly id: string } {
  const providerId = gatewayProviderId(model.instanceId);
  const slug =
    providerId !== null && model.slug.toLowerCase().startsWith(`${providerId}/`)
      ? model.slug.slice(providerId.length + 1)
      : model.slug;
  const slash = slug.indexOf("/");
  if (slash > 0) {
    return { maker: slug.slice(0, slash).toLowerCase(), id: slug.slice(slash + 1).toLowerCase() };
  }
  // opencode names the gateway as its sub-provider, and Pi its provider id: neither is a maker.
  const subProvider = model.subProvider?.toLowerCase();
  const maker =
    subProvider && subProvider !== providerId && subProvider !== gatewayName?.toLowerCase()
      ? subProvider
      : isLibraosGatewayInstanceId(model.instanceId)
        ? (OWN_MAKER[model.driverKind] ?? null)
        : null;
  return { maker, id: slug.toLowerCase() };
}

const MAKER_AGENT: Readonly<Record<string, string>> = { anthropic: "claudeAgent", openai: "codex" };
const OTHER_AGENTS = ["opencode", "pi", "codex"];

/**
 * Which agent runs a gateway model unless the person picked another: its maker's own agent, else
 * OpenCode, Pi, then Codex. Claude Code comes last for another maker's model. Lower runs first.
 */
export function gatewayAgentRank(maker: string | null, driverKind: string): number {
  const own = maker === null ? undefined : MAKER_AGENT[maker];
  const order = own === undefined ? OTHER_AGENTS : [own, ...OTHER_AGENTS];
  const rank = order.indexOf(driverKind);
  return rank !== -1 ? rank : driverKind === "claudeAgent" ? order.length + 1 : order.length;
}
