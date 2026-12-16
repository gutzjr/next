import type { LibraosTeam, LibraosTeamAccount, LibraosTeamPerson } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { isPersonalAccount } from "./libraosTeams.logic";

const own = (plan: string, extra: Partial<LibraosTeamAccount> = {}) => ({
  group: "own" as const,
  role: "owner" as const,
  plan,
  ...extra,
});

const person = (role: LibraosTeamPerson["role"]): LibraosTeamPerson => ({
  id: role === "owner" ? "owner" : `p_${role}`,
  email: `${role}@example.com`,
  role,
  billingOnly: false,
  spendUsd: null,
  usedPercent: null,
  limitPercent: null,
  limitDefault: false,
});

const nobody: Pick<LibraosTeam, "people" | "invites"> = { people: [person("owner")], invites: [] };

describe("isPersonalAccount", () => {
  it("is the person's own account on a plan that is not Team, with nobody in it", () => {
    expect(isPersonalAccount(own("Plus"), nobody)).toBe(true);
    expect(isPersonalAccount(own("Pro"), { people: [], invites: [] })).toBe(true);
    expect(isPersonalAccount(own(""), nobody)).toBe(true);
  });

  it("is a Team on a Team or Enterprise plan, even with nobody in it", () => {
    expect(isPersonalAccount(own("Team"), nobody)).toBe(false);
    expect(isPersonalAccount(own("team (annual)"), nobody)).toBe(false);
    expect(isPersonalAccount(own("Teams"), nobody)).toBe(false);
    expect(isPersonalAccount(own("Enterprise"), nobody)).toBe(false);
  });

  it("is a Team with a Member, a Viewer or a pending invite in it", () => {
    expect(
      isPersonalAccount(own("Plus"), { ...nobody, people: [person("owner"), person("member")] }),
    ).toBe(false);
    expect(
      isPersonalAccount(own("Plus"), { ...nobody, people: [person("owner"), person("viewer")] }),
    ).toBe(false);
    expect(
      isPersonalAccount(own("Plus"), {
        ...nobody,
        invites: [
          { id: "i1", email: "a@x.com", role: "viewer", expiresAt: "2027-01-01T00:00:00Z" },
        ],
      }),
    ).toBe(false);
  });

  it("is never someone else's account", () => {
    expect(isPersonalAccount(own("Plus", { group: "managed" }), nobody)).toBe(false);
    expect(isPersonalAccount(own("Plus", { group: "viewer", role: "viewer" }), nobody)).toBe(false);
    expect(isPersonalAccount(own("Plus", { group: "member", role: "member" }), nobody)).toBe(false);
  });
});
