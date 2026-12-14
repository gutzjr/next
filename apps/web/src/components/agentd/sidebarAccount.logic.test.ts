import { describe, expect, it } from "vite-plus/test";

import { accountInitials, sidebarAccount } from "./sidebarAccount.logic";

describe("accountInitials", () => {
  it("takes one letter from each of two name parts", () => {
    expect(accountInitials("jarod.zhao@example.com")).toBe("JZ");
    expect(accountInitials("ada_lovelace+work@example.com")).toBe("AL");
  });

  it("takes the first two letters of a single name", () => {
    expect(accountInitials("ada@example.com")).toBe("AD");
    expect(accountInitials("x@example.com")).toBe("X");
  });

  it("never returns an empty avatar", () => {
    expect(accountInitials("@example.com")).toBe("?");
  });
});

describe("sidebarAccount", () => {
  it("claims nothing before the status is read", () => {
    expect(sidebarAccount(null)).toEqual({ kind: "unknown" });
  });

  it("is signed out while no key is connected", () => {
    expect(sidebarAccount({ connected: false, account: null })).toEqual({ kind: "signedOut" });
  });

  it("names no account for a pasted key", () => {
    expect(sidebarAccount({ connected: true, account: null })).toEqual({ kind: "apiKey" });
  });

  it("labels the account with its workspace", () => {
    expect(
      sidebarAccount({
        connected: true,
        account: { email: "jarod.zhao@example.com", workspace: "Nebula" },
      }),
    ).toEqual({
      kind: "account",
      email: "jarod.zhao@example.com",
      initials: "JZ",
      label: "Nebula",
    });
  });

  it("falls back to the email's name when the workspace only repeats the email", () => {
    expect(
      sidebarAccount({
        connected: true,
        account: { email: "ada@example.com", workspace: "ADA@example.com" },
      }),
    ).toMatchObject({ kind: "account", label: "ada" });
  });
});
