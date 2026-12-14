# Cloud workspaces

Workspaces are a preview. A workspace is a machine in the cloud with LibraOS Engine inside it. It
keeps running when this computer sleeps or is off, and it is billed by the hour up to a spending
limit you set. You open one from the **LibraOS Engine** page.

Use a workspace when you want a machine that stays between tasks, with its own disk, credentials
and terminal. A worker on your machine uses this computer, and a
[Cloud Workers](./workers.md#start-a-task) task runs on LibraOS and delivers a branch.

## What you need

- **LibraOS Next 0.7.0 or later.** Workspaces need LibraOS Engine v0.1.33 or later, which the
  installers include. The **Workspaces** section shows on the **LibraOS Engine** page once LibraOS
  Engine is set up there, and not at all with a LibraOS Engine from before workspaces.
- **A LibraOS account, or a gateway key.** Signed out, the section says "This needs a LibraOS
  account" and offers **Sign in to LibraOS**. Below that you can instead enter a **Gateway
  address** and a **Gateway key** from that gateway and choose **Save key**. The key goes to
  LibraOS Engine and isn't kept by the app.
- **A Computing Gateway with workspaces turned on.** When the gateway has them off, the section
  says "The connected Computing Gateway has workspaces turned off." and has no **New workspace**
  form.

## Open a workspace

The **New workspace** form is at the bottom of the **Workspaces** section.

1. Enter a name: lowercase letters, digits and hyphens, starting with a letter or digit.
2. Optionally give a GitHub repository as `OWNER/REPO` in **Repository to check out (optional)**.
   It starts on the current project's repository when that is on GitHub.
3. Set the **Spending limit**, for **a day** or **a month**. It starts on LibraOS Engine's default.
4. Choose **Open workspace**. Starting the machine and LibraOS Engine inside it takes a few minutes.

Under the fields, the form shows the price for an hour while running and the amount available. It
also names this computer's git name and email, which commits inside use "unless LibraOS Console
gives the workspace its own."

If this computer is signed in to GitHub, you can tick **Bring GitHub sign-in (account) into this
workspace**, where the label names your GitHub account. It is never ticked for you. With the tick,
this computer's GitHub token is copied inside, and it "works for tasks inside until you remove it
there or remove the workspace."

Once the workspace is open, its card lists anything **Still to set inside**, with the command to
run on this computer or in the workspace's **Terminal**.

A repository is checked out while the workspace opens only if GitHub is already signed in inside
it. Otherwise, including when the sign-in came from the tick, the card says the repository "isn’t
checked out" yet and that "A task there can’t start until it is." Set GitHub under **Credentials**
if it is still missing, then run the command the card shows in **Terminal**. It clones the
repository if needed and sets it up so a worker can start in it, and it is safe to run again.

## Use a workspace

A running workspace has **Terminal** and **Ports** on its card. Press the workspace's name for its
details: **Open dash**, **Credentials**, **Allow AI sessions**, **Save** and **Remove**.

- **Terminal** opens a shell inside the workspace, on the card. **Close terminal** ends it, and so
  does leaving the **LibraOS Engine** page.
- **Ports** lists what is listening inside, read when you open the panel and on **Refresh**.
  **Forward** gives a port an address on this computer, with **Open** and **Stop forwarding**. It
  listens on `127.0.0.1` of the computer that runs LibraOS Engine, so only that computer reaches
  it, and **Ports** is offered only in the desktop app on that computer or on a page opened at a
  localhost address. A forward stays up after you hide the panel, until **Stop forwarding** or
  until the workspace stops.
- **Open dash** opens the workspace's own task board. In the desktop app on the computer that runs
  LibraOS Next, it opens in your browser. From any other client, the card says the dash runs on
  that computer and gives its address there. It runs until you choose **Close dash** or leave the
  page.
- **Credentials** shows the **Git identity**, **GitHub** and **Model** set inside and where each
  comes from. They stay inside through save and wake until you clear them, and nothing is shown
  back once saved. GitHub is optional, and "Needed for private repositories, pushes and pull
  requests": choose **Use this computer’s GitHub sign-in**, or run `gh auth login` in
  **Terminal**. A model key is optional too, because LibraOS Engine gives the workspace a key of
  its own from the gateway. To use another, choose **Use my own key**, or run `claude` or
  `codex login` in **Terminal** to sign in to a subscription inside.

## Start a task in a workspace

Once this computer has opened a workspace, **Run on** in
[**Hand to a worker**](./workers.md#start-a-task) lists **Workspace** and its name for each one.
The task runs in the workspace's own checkout of the repository and uses the workspace's sign-ins,
so this checkout's branch, git identity and worker sign-in aren't checked. Unless you choose a
worker, the task starts with the agent from your settings. A saved workspace can be chosen too:
the picker says "saved: Start wakes it".

The workspace's tasks show in **Background tasks** under "In workspace" and its name. Open a row
for the task's state, check result, branch and cost. Looking at tasks never wakes a saved
workspace: the list then shows what the workspace last reported, and says so.

## Allow AI sessions

**Allow AI sessions**, in a workspace's details, decides whether your own AI sessions on this
computer may use that workspace. With it on, they can check on it, start and follow tasks, run
commands inside it that can read the keys you put there, forward its ports, and save or wake it.
Removing it, its spending limit and its credentials stay yours.

Turning it on shows LibraOS Engine's own text about what this allows. Read it and choose
**Allow**. Turning it off takes one click and asks nothing. An AI session can't change this
setting itself.

## Save, wake and remove

- **Save**, in the details of a running workspace, "Stops the machine and keeps its disk." The
  gateway also saves a workspace that is left idle, and one that reaches its spending limit.
- **Wake**, on a saved workspace's card, starts it again.
- **Remove**, in the details, asks first. "Its machine and disk are deleted, with any work not
  pushed. Saved snapshots, pushed branches and pull requests, usage records, and credentials copied
  into it until you revoke them stay."

## Costs and limits

Every price and amount in the section comes from the gateway; the app sets none. A card shows the
price for an hour while running, the spending today and this month, and the spending against the
daily or monthly limit.

At the limit, the gateway saves the workspace and keeps its disk. The card then reads **Saved at
the spending limit** and says to "wake it once the limit allows more, or raise the limit in
Engine’s config.toml." In that state its details offer only **Remove**, and the app has no control
that changes an open workspace's limit.

## Workspaces on a phone

In the LibraOS Next [mobile app](./install.md#mobile-app), open the computer under
**Environments** in settings and choose **LibraOS Engine**. Its **Workspaces** section lists that
computer's workspaces with their state, repository and spending. **Open** shows a running
workspace's terminal, **Wake** starts a saved one, and **Save** asks before it stops one.
Everything else stays on the computer: opening a new workspace, removing one, ports, the dash,
credentials and **Allow AI sessions**.

## If something goes wrong

- **The phone says "This LibraOS Engine has no workspaces."** The computer's LibraOS Engine is
  from before workspaces. The message says to update it on your computer with
  `libraos-engine upgrade`.
- **"Opened from another computer or another LibraOS Engine."** Manage it from there: the card
  has no actions here, and the workspace isn't offered under **Run on**.
- **"The task wasn’t started"**, because the worker doesn't trust the repository's folder in the
  workspace yet. Trust it once from the workspace's **Terminal**, as the message says, then choose
  **Start** again.
- **The connection ended while a task was starting.** Press **Start** again without changing the
  task: it never makes a second one.
- **"There’s no room left under your budget to run a workspace."** **Open workspace** stays off
  while the form says this.
- **"Removed" a workspace "from this computer, but the gateway didn’t confirm."** It "may still
  be running and billed: check your LibraOS account."
