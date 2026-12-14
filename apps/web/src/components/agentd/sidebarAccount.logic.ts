import type { LibraosGatewayStatus } from "@t3tools/contracts";

export type SidebarAccount =
  /** The status is not read yet, or this client cannot read it: nothing is claimed. */
  | { readonly kind: "unknown" }
  | { readonly kind: "signedOut" }
  /** A pasted key: Console never told the app whose it is. */
  | { readonly kind: "apiKey" }
  | {
      readonly kind: "account";
      readonly email: string;
      readonly initials: string;
      /** The workspace when it says more than the email, else the email's name part. */
      readonly label: string;
    };

/** Two letters for the avatar: the first of two name parts (jarod.zhao → JZ), else the first two. */
export function accountInitials(email: string): string {
  const name = email.split("@")[0] ?? "";
  const parts = name.split(/[._+-]+/).filter((part) => part !== "");
  const letters =
    parts.length >= 2 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "?";
}

/** What the sidebar's account button shows for the LibraOS Gateway status. */
export function sidebarAccount(
  status: Pick<LibraosGatewayStatus, "connected" | "account"> | null | undefined,
): SidebarAccount {
  if (status == null) return { kind: "unknown" };
  if (!status.connected) return { kind: "signedOut" };
  if (status.account === null) return { kind: "apiKey" };
  const email = status.account.email.trim();
  if (email === "") return { kind: "apiKey" };
  const workspace = status.account.workspace.trim();
  const label =
    workspace !== "" && workspace.toLowerCase() !== email.toLowerCase()
      ? workspace
      : (email.split("@")[0] ?? email);
  return { kind: "account", email, initials: accountInitials(email), label };
}
