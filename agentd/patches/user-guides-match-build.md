# User guides say what our build does (libraos/docs#76)

Fifteen guides in `docs/user/` are about to be published on the docs site (libraos/docs#76). Each
was read against this repository's code at 0.7.2 for what our build hides, renames or does not
ship. Docs only; no code changes. `diffs.md` and `terminal.md` needed nothing.

## Upstream files changed

- `docs/user/install.md`: macOS updates install themselves from 0.4.0 (as `updating.md` says); the
  `lnext` command's earlier names are `agentd-next` and `t3`, not `lnext` itself.
- `docs/user/faq.md`: the custom gateway link goes to the welcome page's section on gateways, and
  "the fork's" is gone, since the published page has no fork to refer to.
- `docs/user/welcome-page.md`: one "AgentD Next" left from before the rename.
- `docs/user/thread-sidebar.md`: grouping by project is on by default on web and desktop and is
  called **Group sessions by project** there (patch 7); the picker note follows; scheduled tasks
  and delegated tasks are off (`agentdProductProfile.ts`), so both mentions are gone; thread group
  tools are offered to outside agents, not to a thread's agent by default (patch 6).
- `docs/user/composer.md`: model mentions no longer cite delegation, which is off.
- `docs/user/permission-modes.md`, `docs/user/source-control.md`, `docs/user/remote-access.md`:
  the agent tools for pull requests, issues and threads are off by default (patch 6). Each says so
  where it describes them; `source-control.md` and `remote-access.md` name the setting that turns
  them on, and `source-control.md` names its file for both server homes (`~/.agentd-desktop`, and
  `~/.t3` on an SSH host).
- `docs/user/browser.md`: the browser is in project threads only (patch 81), and by default the
  right panel opens on it when an agent uses it (patch 89).
- `docs/user/providers-claude.md`: **Do it in a terminal instead** is in no build of ours.
- `docs/user/providers-codex.md`: **Manage usage** is ChatGPT's usage, not LibraOS credits.
- `docs/user/providers-opencode.md`: opencode is on by default here (patch 11); the mobile button
  is **Refresh providers**.
- `docs/user/remote-access.md`: `lnext up` and the SSH runner need a release mirror (patch 4,
  libraos/next#552), and the SSH runner installs to `~/.t3/runtime`; the phone app is not in the
  stores yet, and its browser fallback pairs only on this computer's network (release builds set no
  `VITE_HOSTED_APP_URL`); **Sign in to LibraOS** is under **Settings → Environments**; the scheduled tasks
  sentence and the hosted relay's `relay:configure` scope are gone; the empty Troubleshooting
  heading left by patch 233 is gone.

## Our own file changed

- `docs/user/workers.md`: Cloud Workers are linked in **Settings → Workers → Cloud Workers**
  (patch 433); three "Core" are "LibraOS Engine".

## In a sync

Take upstream's text for these guides, then check the lines above still hold: upstream will keep
describing scheduled tasks, delegation and its agent tools as on.
