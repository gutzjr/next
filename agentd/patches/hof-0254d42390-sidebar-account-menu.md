# hof-0254d42390 — The sidebar footer is one account button

The sidebar footer ended in a row of six icon buttons (Settings, Pull requests, Issues, Usage, Customize, LibraOS Engine). It is now one compact account button: the LibraOS account's initials and its workspace (else the email's name). Its menu names the account at the top, then Settings and the same destinations under the same conditions (Pull requests and Issues only where supported), then **Log out** while a LibraOS Gateway key is connected, or **Sign in to LibraOS** while none is. Log out removes the key here without the browser approval that revoking it in LibraOS takes (Settings → Providers' Disconnect still does that); the status is read again, so the footer turns to **Sign in** without a reload. Utility pages keep their Back button. Settings keeps its keybinding and command palette entry.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/SidebarAccountMenu.tsx` (+ browser test) — The button and its menu.
- `apps/web/src/components/agentd/sidebarAccount.logic.ts` (+ test) — Initials and label from the Gateway status.
- `apps/web/src/lib/libraosGatewayState.ts` — `useLibraosLogOut`.
- `apps/web/src/components/agentd/AgentdPage.browser.test.tsx` — Opens LibraOS Engine through the menu.

Upstream files changed:

- `apps/web/src/components/sidebar/SidebarChrome.tsx` — The icon row is replaced by `SidebarAccountMenu`.
- `apps/web/src/i18n/translations/*.json` — The new strings, translated in every locale.
