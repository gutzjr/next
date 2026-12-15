# hof-0254d42390 — The sidebar footer is one account button

The sidebar footer had an account chip (from `1855-sidebar-account-chip`) above a row of icon buttons (Settings, Pull requests, Issues, Usage, Customize, Machines, LibraOS Engine). Both are now one compact account button: the LibraOS account's initials and its workspace (else the email's name), or **Not signed in**. Its menu says **LibraOS account** with the email, workspace, role and plan at the top, then Settings, **Account & credits** and **Plans & billing** (owners only), then the pages the icon row had under the same conditions (Pull requests and Issues where supported, and none of the three optional entries the user hid), then **Sign out** while a key is connected, or **Sign in to LibraOS** while none is. Sign out is `useLibraosSignOut` from `workspace-source`: it removes the key here and revokes nothing. Sign in starts the browser sign-in during the click and opens Settings → Account, which follows it. The LibraOS Engine row above stays. On pull request, issue, project and workflow pages, Back sits in its own row above the button. Settings keeps its keybinding and command palette entry.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/SidebarAccountMenu.tsx` (+ browser test) — The button and its menu; replaces `SidebarAccountChip.tsx`.
- `apps/web/src/components/agentd/sidebarAccount.logic.ts` (+ test) — Initials and label from the Gateway status.
- `apps/web/src/components/agentd/AgentdPage.browser.test.tsx` — Opens LibraOS Engine through the menu.
- `docs/user/customize.md`, `docs/user/workspaces.md` — Customize and Machines are in the account menu.

Upstream files changed:

- `apps/web/src/components/sidebar/SidebarChrome.tsx` — The account chip and the icon row are replaced by `SidebarAccountMenu`; Back gets its own row.
- `apps/web/src/i18n/translations/*.json` — The menu's strings, translated in every locale.
- `docs/user/usage.md` — Usage is in the account menu.
