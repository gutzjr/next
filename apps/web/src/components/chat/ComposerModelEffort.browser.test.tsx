import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerPickerFooter, describeComposerEffort } from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

const libraosSignIn = vi.hoisted(() => ({
  current: { plan: false as boolean | null, keyFromSignIn: true as boolean | null },
}));
// agentd reads the LibraOS sign-in; each test says whether its account has a plan allowance and
// whether the Gateway agents' key was made by signing in.
vi.mock("../agentd/useLibraosLimitAccount", () => ({
  useLibraosLimitAccount: () => null,
  useLibraosSignInFacts: () => libraosSignIn.current,
}));
/** The LibraOS account has, or lacks, a plan allowance until the test ends. */
function withLibraosPlan(plan: boolean | null, keyFromSignIn: boolean | null = true): Disposable {
  libraosSignIn.current = { plan, keyFromSignIn };
  return {
    [Symbol.dispose]() {
      libraosSignIn.current = { plan: false, keyFromSignIn: true };
    },
  };
}

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Footer() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  return (
    <>
      <ComposerPickerFooter
        traits={traits}
        environmentId={null}
        runtimeMode="full-access"
        runtimeModeOptions={[]}
        onRuntimeModeChange={() => {}}
      />
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
      <p role="note">{describeComposerEffort(traits, "label", "sm").suffix}</p>
    </>
  );
}

it("slides an agent's reasoning and keeps its other options as chips", async () => {
  await using screen = await render(<Footer />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");
  await expect.element(screen.getByRole("note")).toHaveTextContent("Med");

  const slider = screen.getByRole("slider", { name: "Thinking" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Med");
  await expect.element(slider).toHaveAttribute("aria-valuemax", "2");
  await userEvent.click(slider);
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await expect.element(screen.getByRole("note")).toHaveTextContent("High");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");

  const autoApprove = screen.getByRole("button", { name: "Auto-approve tools" });
  await expect.element(autoApprove).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(autoApprove);
  await expect.element(autoApprove).toHaveAttribute("aria-pressed", "true");

  await expect.element(screen.getByRole("button", { name: "Speed: Standard" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

const speedModel: ServerProviderModel = {
  slug: "claude-opus-5-5",
  name: "Claude Opus 5.5",
  isCustom: false,
  capabilities: createModelCapabilities({
    optionDescriptors: [
      { id: "fastMode", label: "Fast Mode", type: "boolean" },
      { id: "ultracode", label: "Ultracode", type: "boolean" },
    ],
  }),
};

function renderSpeedFooter(provider: Pick<ServerProvider, "instanceId" | "auth">) {
  return render(
    <ComposerPickerFooter
      traits={{
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: provider.instanceId,
        models: [speedModel],
        model: speedModel.slug,
        modelOptions: [],
        onModelOptionsChange: () => {},
      }}
      environmentId={null}
      provider={provider}
      runtimeMode="full-access"
      runtimeModeOptions={[]}
      onRuntimeModeChange={() => {}}
    />,
    { router: false }, // no routes involved
  );
}

it("explains Fast and Ultracode where they are toggled", async () => {
  await using screen = await renderSpeedFooter({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    auth: { status: "authenticated", type: "apiKey", label: "Claude API Key" },
  });
  const fast = screen.getByRole("button", { name: "Fast" });
  const ultracode = screen.getByRole("button", { name: "Ultracode" });
  const fastDescription = page.getByText(/higher price per token/);

  await expect.element(fast).toHaveAttribute("aria-pressed", "false");
  await fast.hover();
  await expect.element(fastDescription).toBeVisible();
  await userEvent.unhover(fast);
  await expect.element(fastDescription).not.toBeInTheDocument();
  await ultracode.hover();
  await expect.element(page.getByText(/Uses many times the tokens/)).toBeVisible();
});

it.each([
  {
    route: "a subscription",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "team", label: "Claude Team Subscription" },
    plan: false,
    fast: /faster output\. Uses your subscription's quota faster/,
  },
  {
    route: "a LibraOS plan",
    instanceId: "libraosClaude",
    auth: { status: "authenticated" },
    plan: true,
    fast: /faster output\. Uses your LibraOS plan allowance faster/,
  },
  {
    route: "LibraOS credits",
    instanceId: "libraosClaude",
    auth: { status: "authenticated" },
    plan: false,
    fast: /faster output, at a higher price per token/,
  },
  {
    route: "an API key",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", type: "apiKey", label: "Claude API Key" },
    plan: false,
    fast: /faster output, at a higher price per token/,
  },
  {
    route: "a relay nobody can tell about",
    instanceId: "claudeAgent",
    auth: { status: "authenticated", endpoint: "https://relay.example.com" },
    plan: true,
    fast: /faster output\. Costs more than Standard/,
  },
  {
    route: "a custom gateway at the LibraOS Gateway, while the sign-in has a plan",
    instanceId: "gw-acme-claude",
    auth: { status: "authenticated", type: "customEndpoint", endpoint: "https://api.libraos.com" },
    plan: true,
    fast: /faster output\. Costs more than Standard/,
  },
  {
    route: "a pasted Gateway key, while the sign-in has a plan",
    instanceId: "libraosClaude",
    auth: { status: "authenticated" },
    plan: true,
    fromSignIn: false,
    fast: /faster output\. Costs more than Standard/,
  },
] as const)("says what Fast costs on $route", async (billing) => {
  using _plan = withLibraosPlan(billing.plan, "fromSignIn" in billing ? billing.fromSignIn : true);
  await using screen = await renderSpeedFooter({
    instanceId: ProviderInstanceId.make(billing.instanceId),
    auth: billing.auth,
  });
  await screen.getByRole("button", { name: "Fast" }).hover();
  await expect.element(page.getByText(billing.fast)).toBeVisible();
});
