# Run on → Cloud (libraos/core#2061, P1)

A new thread's **Run on** starts with **Cloud** in the desktop app beside LibraOS Engine, when Engine lists workspaces for the signed-in LibraOS account and either one is this computer's or it can open one. Choosing it marks the draft's target; nothing navigates. The first choice per account shows a confirmation: the price an hour from Engine's `workspace defaults` (said plainly when unknown), models billed separately, the daily and monthly limits ($2 and $20, editable), and that an idle workspace is saved and costs nothing while saved. The acceptance, the limits and the workspace last used are kept per account in this app's local storage. A chosen target stays listed and shown even when its row would go (the workspace list failed, the project reached that machine), since Send goes there; picking anything else in Run on leaves it.

Every other machine saved here is listed after the machines with the project, even when the project isn't on it: choosing one clones the project there on send. One that can't take it is disabled with the reason: the project has no Git remote, it isn't connected, its config hasn't loaded, or its host refused the source-control write scope. A session not read yet is no refusal; that was why a connected workspace could be missing from the add-to targets.

On send with a target, the composer keeps the draft and shows each step on one line, with the error and **Retry** when one fails: pick the workspace (the last used, else the only one, else one named `cloud`, else open `cloud` with the confirmed limits), wake it if saved, connect it as a machine (the card's flow, `workspaceConnect.ts`, opening the device-code approval page by itself and waiting inline), then the project there (the same repository if it is there, else a clone through Add to another machine's path, then a fetch and the chosen branch, never over uncommitted work), and with no repository a project at the workspace's home folder. The draft is then pointed at that project and sent as usual, as the person left it when they pressed Send: choosing another target meanwhile drops the send, and an edit keeps the draft for another Send, as the composer does while it routes one. The steps are `cloudRun.logic.ts` (tested with fakes), the real ones `cloudRun.ts`.

Ours: `apps/web/src/components/agentd/{cloudRun.logic.ts,cloudRun.ts,CloudRunConfirm.tsx,useRunOnSend.tsx,workspaceConnect.ts,runOnEntries.ts}` and their tests; `AgentdWorkspaceMachine.tsx` uses `workspaceConnect.ts`; `apps/server/src/agentd/agentdWorkspaces.ts` passes both limits to `workspace open`; `packages/contracts/src/agentd.ts` adds `limits`.

Follow-ups: connecting without a device code needs a Console change; idle save is P2 (Engine opens workspaces kept running until then); the clone goes through next#611's `checkout` action once it lands (the `TODO(next#611)` seam in `cloudRun.ts`); the model choice is kept as is, so a provider the workspace lacks shows the composer's usual error.

## Upstream files changed

- `apps/web/src/components/BranchToolbar.tsx`: pass the project to the entries, list target entries as choices in the merged menu, and leave a chosen target (read from the store, so even one whose row is gone) when a machine or Auto is picked.
- `apps/web/src/components/BranchToolbarEnvironmentSelector.tsx`: Cloud first, the machines to add the project to after the machines, a chosen target as the value, and a blocked one disabled with its reason.
- `apps/web/src/components/ChatView.tsx`: a send with a target runs the steps first and shows their line in the banner stack, and reports a draft edited or moved meanwhile instead of sending it; the resend readiness is shared with Work locally.
- `apps/web/src/components/AddProjectToMachineDialog.tsx`: export `projectSubdirectory`.
- `apps/web/src/routes/__root.tsx`: one `<CloudRunConfirmHost />`.
- `apps/web/src/state/session.ts`: `useEnvironmentsDenyingScope`, the environments whose host answered without a scope.
- `apps/web/src/i18n/translations/*.json`: the new copy.
