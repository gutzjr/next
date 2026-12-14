import type { LibraosGatewayAccount } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    data: { connected: true, account: null } as {
      connected: boolean;
      account: LibraosGatewayAccount | null;
    },
    set(next: { connected: boolean; account: LibraosGatewayAccount | null }) {
      store.data = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { store, start: vi.fn(), logOut: vi.fn() };
});

vi.mock("../../lib/libraosGatewayState", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useLibraosGateway: () => ({
      environmentId: "env-1",
      data: useSyncExternalStore(state.store.subscribe, () => state.store.data),
    }),
    useLibraosSignIn: () => ({ canChange: true, start: state.start }),
    // The real command reads the status again after; signed out is what that read returns.
    useLibraosLogOut: () => ({
      canLogOut: true,
      logOut: async () => {
        state.logOut();
        state.store.set({ connected: false, account: null });
      },
    }),
  };
});

import { SidebarMenu, SidebarProvider } from "../ui/sidebar";
import { SidebarAccountMenu } from "./SidebarAccountMenu";

function Footer() {
  return (
    <SidebarProvider>
      <SidebarMenu>
        <SidebarAccountMenu />
      </SidebarMenu>
    </SidebarProvider>
  );
}

it("shows the account and logs out to the signed-out state without a reload", async () => {
  state.store.set({
    connected: true,
    account: { email: "jarod.zhao@example.com", workspace: "Nebula" },
  });
  await using screen = await render(<Footer />);
  const button = screen.getByTestId("sidebar-account-button");
  await expect.element(button).toHaveTextContent("JZNebula");

  await button.click();
  await expect
    .element(page.getByTestId("sidebar-account-heading"))
    .toHaveTextContent("jarod.zhao@example.com");
  for (const name of ["Settings", "Usage", "Customize", "LibraOS Engine"]) {
    await expect.element(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
  }
  await expect
    .element(page.getByRole("menuitem", { name: "Sign in to LibraOS" }))
    .not.toBeInTheDocument();

  await page.getByRole("menuitem", { name: "Log out" }).click();
  expect(state.logOut).toHaveBeenCalledOnce();
  await expect.element(button).toHaveTextContent("Sign in");

  await button.click();
  await expect
    .element(page.getByTestId("sidebar-account-heading"))
    .toHaveTextContent("Not signed in to LibraOS");
  await expect.element(page.getByRole("menuitem", { name: "Log out" })).not.toBeInTheDocument();
  await page.getByRole("menuitem", { name: "Sign in to LibraOS" }).click();
  expect(state.start).toHaveBeenCalledOnce();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
});

it("offers Log out for a pasted key, which names no account", async () => {
  state.store.set({ connected: true, account: null });
  await using screen = await render(<Footer />);
  await screen.getByTestId("sidebar-account-button").click();
  await expect
    .element(page.getByTestId("sidebar-account-heading"))
    .toHaveTextContent("Connected with an API key");
  await expect.element(page.getByRole("menuitem", { name: "Log out" })).toBeVisible();
});

it("opens Settings from the menu", async () => {
  state.store.set({ connected: false, account: null });
  await using screen = await render(<Footer />);
  await screen.getByTestId("sidebar-account-button").click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  expect(screen.router?.state.location.pathname).toMatch(/^\/settings/);
});
