import { useNavigate } from "@tanstack/react-router";
import {
  ActivityIcon,
  ChartNoAxesColumnIcon,
  ChevronsUpDownIcon,
  LogInIcon,
  LogOutIcon,
  PuzzleIcon,
  SettingsIcon,
  UserIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import type { ReactNode } from "react";

import {
  useLibraosGateway,
  useLibraosLogOut,
  useLibraosSignIn,
} from "../../lib/libraosGatewayState";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";
import { IssueGlyph } from "../issue/issuePresentation";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import { sidebarAccount } from "./sidebarAccount.logic";

/**
 * The sidebar footer's account button: the LibraOS account's initials and a short label. Its menu
 * names the account, then Settings and the utility pages, then Log out while one is connected, or
 * Sign in while none is.
 */
export function SidebarAccountMenu() {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const gateway = useLibraosGateway();
  const environmentId = gateway.environmentId;
  const signIn = useLibraosSignIn(environmentId);
  const { canLogOut, logOut } = useLibraosLogOut(environmentId);
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const account = sidebarAccount(environmentId === null ? null : gateway.data);

  const go = (to: () => void) => () => {
    if (isMobile) setOpenMobile(false);
    to();
  };

  let avatar: ReactNode = <UserIcon aria-hidden="true" className="size-3" />;
  let label: string;
  let heading: string;
  switch (account.kind) {
    case "account":
      avatar = account.initials;
      label = account.label;
      heading = account.email;
      break;
    case "apiKey":
      label = gt("API key");
      heading = gt("Connected with an API key");
      break;
    case "signedOut":
      label = gt("Sign in", { $context: "account button label when signed out of LibraOS" });
      heading = gt("Not signed in to LibraOS");
      break;
    case "unknown":
      label = gt("Account");
      heading = gt("Account");
      break;
  }
  const connected = account.kind === "account" || account.kind === "apiKey";

  return (
    <SidebarMenuItem className="min-w-0 shrink">
      <Menu>
        <MenuTrigger
          render={
            <SidebarMenuButton
              aria-label={gt("Account menu: {label}", { label: heading })}
              className="max-w-44"
              size="sm"
              data-testid="sidebar-account-button"
            />
          }
        >
          <span
            aria-hidden="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-3xs font-semibold text-primary"
          >
            {avatar}
          </span>
          <span className="min-w-0 truncate">{label}</span>
          <ChevronsUpDownIcon aria-hidden="true" className="size-3 shrink-0 opacity-60" />
        </MenuTrigger>
        <MenuPopup side="top" align="start" className="min-w-56">
          <div
            className="truncate px-2 pt-1 pb-1.5 text-xs text-muted-foreground"
            data-testid="sidebar-account-heading"
          >
            {heading}
          </div>
          <MenuSeparator />
          <MenuItem onClick={go(() => void navigate({ to: "/settings" }))}>
            <SettingsIcon />
            {gt("Settings")}
          </MenuItem>
          {pullRequestsSupported ? (
            <MenuItem
              onClick={go(
                () =>
                  void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
              )}
            >
              <PullRequestGlyph.pullRequest />
              {gt("Pull requests")}
            </MenuItem>
          ) : null}
          {issuesSupported ? (
            <MenuItem
              onClick={go(
                () => void navigate({ to: "/issues", search: readIssueListPreferences() }),
              )}
            >
              <IssueGlyph.issue />
              {gt("Issues", { $context: "sidebar link to the list of issues" })}
            </MenuItem>
          ) : null}
          <MenuItem onClick={go(() => void navigate({ to: "/usage" }))}>
            <ChartNoAxesColumnIcon />
            {gt("Usage")}
          </MenuItem>
          <MenuItem onClick={go(() => void navigate({ to: "/plugins" }))}>
            <PuzzleIcon />
            {gt("Customize")}
          </MenuItem>
          <MenuItem onClick={go(() => void navigate({ to: "/agentd" }))}>
            <ActivityIcon />
            {gt("LibraOS Engine")}
          </MenuItem>
          {connected && canLogOut ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => void logOut()}>
                <LogOutIcon />
                <T>Log out</T>
              </MenuItem>
            </>
          ) : null}
          {account.kind === "signedOut" && signIn.canChange ? (
            <>
              <MenuSeparator />
              <MenuItem
                onClick={go(() => {
                  // Started in the click: the web build may only open the sign-in tab here.
                  void signIn.start();
                  void navigate({ to: "/settings/providers" });
                })}
              >
                <LogInIcon />
                <T>Sign in to LibraOS</T>
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    </SidebarMenuItem>
  );
}
