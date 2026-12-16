import { assert, it } from "@effect/vitest";
import type { LibraosTeamAccount } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { type ConsoleSend, consoleTeamsClient } from "./consoleTeams.ts";

// A fake Console with the team API of libraos/cloud#864, as its handlers answer: an investor who
// manages Acme (billing only), has a seat nowhere and views Beta, with Acme's people and invites.
function fakeConsole(
  options: { readonly flatSeats?: boolean; readonly canOpenTeam?: boolean } = {},
) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const limits = new Map<string, number>([["m_ann", 20]]);
  let billingOnly = true;
  const account = (id: string, name: string, role: string, kind: string) => ({
    account_id: id,
    name,
    role,
    kind,
    billing_only: kind === "managed",
    can_use_models: kind === "own",
    plan: "Team",
    status: id === "acc_beta" ? "payment_failed" : "ok",
  });
  const accounts = [
    account("acc_own", "Lab", "owner", "own"),
    account("acc_acme", "Acme", "owner", "managed"),
    account("acc_beta", "Beta", "observer", "viewer"),
  ];
  const refuse = (status: number, code: string, message: string) => ({
    status,
    body: { code, message, action: "" },
  });
  const send: ConsoleSend = (method, path, body) =>
    Effect.sync(() => {
      calls.push({ method, path, body });
      if (method === "GET" && path === "/v1/me/accounts") {
        return { status: 200, body: accounts.map((a, i) => ({ ...a, current: i === 1 })) };
      }
      if (method === "GET" && path === "/v1/me/teams/summary") {
        return {
          status: 200,
          body: {
            rows: [
              {
                ...accounts[2],
                seats_used: 3,
                seats_included: 3,
                members: 2,
                viewers: 1,
                spend_usd: "40.50",
                weekly_used_percent: 85,
                needs_attention: true,
              },
              {
                ...accounts[1],
                seats_used: 1,
                seats_included: 3,
                members: 1,
                viewers: 0,
                spend_usd: "2.00",
                needs_attention: false,
              },
            ],
            totals: { teams: 2, spend_usd: "42.50", needs_attention: 1 },
            ...(options.canOpenTeam === undefined ? {} : { can_open_team: options.canOpenTeam }),
          },
        };
      }
      if (method === "GET" && path === "/v1/team") {
        return {
          status: 200,
          body: {
            account: { ...accounts[1], current: true },
            seats: {
              used: 1,
              included: options.flatSeats === false ? undefined : 3,
              extra_seat_usd: "99",
              owner_takes_seat: !billingOnly,
            },
            people: [
              { id: "owner", email: "inv@example.com", role: "owner", billing_only: billingOnly },
              {
                id: "m_ann",
                email: "ann@example.com",
                role: "member",
                spend_usd: "2.00",
                used_percent: 12.5,
                limit_pct: limits.get("m_ann"),
              },
              { id: "v_bob", email: "bob@example.com", role: "observer" },
            ],
            invites: [
              {
                id: "inv_1",
                email: "cy@example.com",
                role: "observer",
                expires_at: "2027-01-01T00:00:00Z",
              },
            ],
          },
        };
      }
      if (method === "POST" && path === "/v1/team/invites") {
        const input = body as { emails: string[]; role: string; dry_run: boolean };
        if (input.role === "observer") {
          return {
            status: 200,
            body: {
              dry_run: input.dry_run,
              effect: {
                role: "observer",
                seats_added: 0,
                extra_seats: 0,
                monthly_change_usd: "0",
                needs_confirm: false,
                text: "Sees usage and billing. Can't change anything. Free, no seat.",
              },
              ...(input.dry_run
                ? {}
                : {
                    invites: input.emails.map((email, i) => ({
                      id: `inv_${i + 2}`,
                      email,
                      role: "observer",
                      expires_at: "2027-01-01T00:00:00Z",
                    })),
                    refused: [],
                  }),
            },
          };
        }
        const extra = Math.max(input.emails.length - 2, 0);
        return {
          status: 200,
          body: {
            dry_run: true,
            effect: {
              role: "member",
              seats_left: 2,
              seats_included: 3,
              seats_added: input.emails.length,
              extra_seats: extra,
              extra_seat_usd: "99",
              monthly_change_usd: String(99 * extra),
              needs_confirm: extra > 0,
              text: "Uses models. Takes a seat (2 of 3 left).",
            },
          },
        };
      }
      if (method === "PATCH" && path.startsWith("/v1/team/members/")) {
        const id = decodeURIComponent(path.slice("/v1/team/members/".length));
        if (id === "v_bob") return refuse(400, "viewer_no_limit", "A Viewer uses no models.");
        const pct = (body as { limit_pct: number | null }).limit_pct;
        if (pct === null) limits.delete(id);
        else limits.set(id, pct);
        return { status: 200, body: { id, limit_pct: pct } };
      }
      if (method === "DELETE" && path === "/v1/team/members/m_ann") {
        return { status: 200, body: { removed: "m_ann" } };
      }
      if (method === "DELETE" && path === "/v1/team/invites/inv_1") {
        return { status: 200, body: { revoked: "inv_1" } };
      }
      if (method === "PATCH" && path === "/v1/account/settings") {
        const input = body as { billing_only: boolean; confirm_extra_seat: boolean };
        if (!input.billing_only && !input.confirm_extra_seat) {
          return refuse(409, "seat_needed", "All included seats are in use.");
        }
        billingOnly = input.billing_only;
        return { status: 200, body: { billing_only: billingOnly } };
      }
      if (method === "POST" && path === "/v1/teams") {
        const name = (body as { name: string }).name;
        if (name === "Acme") return refuse(409, "team_name_taken", "You already manage Acme.");
        if (options.canOpenTeam === false) {
          return {
            status: 403,
            body: {
              code: "team_plan_required",
              message: "New teams are part of Team.",
              action: "Upgrade your account to Team, then open the team.",
            },
          };
        }
        return {
          status: 201,
          body: {
            account_id: "acc_new",
            name,
            checkout_url: "https://checkout.stripe.com/c/pay/cs_test_1",
          },
        };
      }
      return { status: 404, body: { error: "not_found" } };
    });
  return { calls, client: consoleTeamsClient(send) };
}

it.effect("reads the person's accounts, with Console's observer as a Viewer", () =>
  Effect.gen(function* () {
    const { client } = fakeConsole();
    const read = yield* client.accounts;
    assert.deepStrictEqual(
      read?.accounts.map((a) => [a.name, a.role, a.group, a.current, a.canUseModels]),
      [
        ["Lab", "owner", "own", false, true],
        ["Acme", "owner", "managed", true, false],
        ["Beta", "viewer", "viewer", false, false],
      ],
    );
  }),
);

// Cloud A+B's own answers (libraos/cloud 572b8526, captured from its handlers, the key's secret
// replaced): Acme's owner opened Next Co from Next and switches to it. `current` is left out where
// false, and `kind` and `key_id` are beyond cloud#864's table.
const NEXT_CO = "ten_ca4a149194afc016322fa36c6db579c2";
const cloudAccount = (current: "ten_acme" | typeof NEXT_CO) => [
  {
    account_id: "ten_acme",
    name: "Acme",
    role: "owner",
    kind: "own",
    billing_only: false,
    can_use_models: true,
    plan: "Team",
    status: "ok",
    ...(current === "ten_acme" ? { current: true } : {}),
  },
  {
    account_id: NEXT_CO,
    name: "Next Co",
    role: "owner",
    kind: "managed",
    billing_only: true,
    can_use_models: false,
    plan: "Team",
    status: "ok",
    ...(current === NEXT_CO ? { current: true } : {}),
  },
];
const cloudAnswers = (switched: boolean): ConsoleSend => {
  const [acme, nextCo] = cloudAccount(switched ? NEXT_CO : "ten_acme");
  return (method, path) =>
    Effect.succeed(
      method === "POST" && path === "/v1/me/switch"
        ? {
            status: 200,
            body: {
              account: { ...nextCo, current: true },
              base_url: "https://api.libraos.com/v1",
              hint: "lk__bGNLm",
              key: "lk_fixture_switched_key",
              key_id: "key_5bd5e753a3a6b0b7",
              name: "LibraOS Next on Mac",
            },
          }
        : path === "/v1/me/accounts"
          ? { status: 200, body: [acme, nextCo] }
          : path === "/v1/me/teams/summary"
            ? {
                status: 200,
                body: {
                  rows: [
                    { ...acme, seats_used: 1, members: 0, viewers: 0, spend_usd: "0.00" },
                    { ...nextCo, seats_used: 0, members: 0, viewers: 0, spend_usd: "0.00" },
                  ].map((row) => ({ ...row, needs_attention: false })),
                  totals: { teams: 2, spend_usd: "0.00", needs_attention: 0 },
                },
              }
            : path === "/v1/team" && switched
              ? {
                  status: 200,
                  body: {
                    account: { ...nextCo, current: true },
                    invites: [],
                    people: [
                      {
                        id: "owner",
                        email: "jo@acme.com",
                        role: "owner",
                        billing_only: true,
                        spend_usd: "0.00",
                      },
                    ],
                    seats: { used: 0, owner_takes_seat: false },
                  },
                }
              : { status: 404, body: undefined },
    );
};

it.effect(
  "reads cloud's own answers: the key's account is current, a managed Team is its own group, a switch carries its key id",
  () =>
    Effect.gen(function* () {
      const row = (a: LibraosTeamAccount) => [
        a.accountId,
        a.role,
        a.group,
        a.current,
        a.canUseModels,
      ];
      const before = consoleTeamsClient(cloudAnswers(false));
      assert.deepStrictEqual((yield* before.accounts)?.accounts.map(row), [
        ["ten_acme", "owner", "own", true, true],
        [NEXT_CO, "owner", "managed", false, false],
      ]);
      const summary = yield* before.summary;
      assert.deepStrictEqual(summary?.rows.map(row), [
        ["ten_acme", "owner", "own", true, true],
        [NEXT_CO, "owner", "managed", false, false],
      ]);
      assert.deepStrictEqual(summary?.totals, { teams: 2, spendUsd: 0, needsAttention: 0 });

      const switched = yield* before.switchTo(NEXT_CO);
      assert.strictEqual(switched.key, "lk_fixture_switched_key");
      assert.strictEqual(switched.keyId, "key_5bd5e753a3a6b0b7");
      assert.deepStrictEqual(switched.account, {
        accountId: NEXT_CO,
        name: "Next Co",
        role: "owner",
        group: "managed",
        billingOnly: true,
        canUseModels: false,
        plan: "Team",
        status: "ok",
        current: true,
      });

      const after = consoleTeamsClient(cloudAnswers(true));
      assert.deepStrictEqual((yield* after.accounts)?.accounts.map(row), [
        ["ten_acme", "owner", "own", false, true],
        [NEXT_CO, "owner", "managed", true, false],
      ]);
      const team = yield* after.team;
      assert.deepStrictEqual(team && row(team.account), [NEXT_CO, "owner", "managed", true, false]);
      assert.deepStrictEqual(team?.seats, {
        used: 0,
        included: null,
        extra: 0,
        extraSeatUsd: null,
        capped: false,
        ownerTakesSeat: false,
      });
      assert.deepStrictEqual(
        team?.people.map((p) => [p.id, p.role, p.billingOnly]),
        [["owner", "owner", true]],
      );
    }),
);

it.effect("reads All teams' rows and totals, with dollar amounts as numbers", () =>
  Effect.gen(function* () {
    const { client } = fakeConsole();
    const summary = yield* client.summary;
    assert.deepStrictEqual(summary?.totals, { teams: 2, spendUsd: 42.5, needsAttention: 1 });
    const beta = summary?.rows[0];
    assert.strictEqual(beta?.status, "payment_failed");
    assert.strictEqual(beta?.spendUsd, 40.5);
    assert.strictEqual(beta?.weeklyUsedPercent, 85);
    assert.isNull(summary?.rows[1]?.weeklyUsedPercent);
    // A Console from before libraos/cloud#877 does not say who may open a team.
    assert.notProperty(summary, "canOpenTeam");
    assert.isTrue((yield* fakeConsole({ canOpenTeam: true }).client.summary)?.canOpenTeam);
    assert.isFalse((yield* fakeConsole({ canOpenTeam: false }).client.summary)?.canOpenTeam);
  }),
);

it.effect("reads the Team, its people with their limits and its invites", () =>
  Effect.gen(function* () {
    const { client } = fakeConsole();
    const team = yield* client.team;
    assert.deepStrictEqual(team?.seats, {
      used: 1,
      included: 3,
      extra: 0,
      extraSeatUsd: 99,
      capped: false,
      ownerTakesSeat: false,
    });
    assert.deepStrictEqual(
      team?.people.map((p) => [p.id, p.role, p.limitPercent, p.spendUsd]),
      [
        ["owner", "owner", null, null],
        ["m_ann", "member", 20, 2],
        ["v_bob", "viewer", null, null],
      ],
    );
    assert.deepStrictEqual(team?.invites[0]?.role, "viewer");
  }),
);

it.effect("prices an invite without sending it, and sends Viewers as Console's observers", () =>
  Effect.gen(function* () {
    const { client, calls } = fakeConsole();
    const priced = yield* client.invite({
      emails: ["a@x.com", "b@x.com", "c@x.com"],
      role: "member",
      dryRun: true,
      confirmExtraSeat: false,
    });
    assert.deepStrictEqual(priced.effect, {
      role: "member",
      seatsLeft: 2,
      seatsIncluded: 3,
      seatsAdded: 3,
      extraSeats: 1,
      extraSeatUsd: 99,
      monthlyChangeUsd: 99,
      needsConfirm: true,
      refusal: null,
    });
    assert.lengthOf(priced.sent, 0);
    const sent = yield* client.invite({
      emails: ["d@x.com"],
      role: "viewer",
      dryRun: false,
      confirmExtraSeat: false,
    });
    assert.deepStrictEqual(calls.at(-1)?.body, {
      emails: ["d@x.com"],
      role: "observer",
      dry_run: false,
      confirm_extra_seat: false,
    });
    assert.deepStrictEqual(
      sent.sent.map((i) => [i.email, i.role]),
      [["d@x.com", "viewer"]],
    );
  }),
);

it.effect("changes a limit in place, and a refusal keeps Console's code and words", () =>
  Effect.gen(function* () {
    const { client } = fakeConsole();
    assert.deepStrictEqual(yield* client.setMemberLimit("m_ann", 35), {
      id: "m_ann",
      limitPercent: 35,
    });
    assert.deepStrictEqual(yield* client.setMemberLimit("m_ann", null), {
      id: "m_ann",
      limitPercent: null,
    });
    const refused = yield* Effect.flip(client.setMemberLimit("v_bob", 10));
    assert.strictEqual(refused.code, "viewer_no_limit");
    assert.strictEqual(refused.message, "A Viewer uses no models.");
    yield* client.removeMember("m_ann");
    yield* client.revokeInvite("inv_1");
  }),
);

it.effect("taking a seat again with none free needs the extra seat agreed", () =>
  Effect.gen(function* () {
    const { client } = fakeConsole();
    const refused = yield* Effect.flip(client.setBillingOnly(false, false));
    assert.strictEqual(refused.code, "seat_needed");
    assert.deepStrictEqual(yield* client.setBillingOnly(false, true), { billingOnly: false });
    assert.isTrue((yield* client.team)?.seats.ownerTakesSeat);
  }),
);

it.effect("opens a new team at Stripe's checkout, or says why not", () =>
  Effect.gen(function* () {
    const { client } = fakeConsole();
    assert.deepStrictEqual(yield* client.newTeam("Gamma"), {
      accountId: "acc_new",
      name: "Gamma",
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1",
    });
    const taken = yield* Effect.flip(client.newTeam("Acme"));
    assert.strictEqual(taken.code, "team_name_taken");
    assert.strictEqual(taken.message, "You already manage Acme.");
    const notOnTeam = yield* Effect.flip(fakeConsole({ canOpenTeam: false }).client.newTeam("G"));
    assert.strictEqual(notOnTeam.code, "team_plan_required");
    assert.strictEqual(
      notOnTeam.message,
      "New teams are part of Team. Upgrade your account to Team, then open the team.",
    );
  }),
);

it.effect("a Console without the team API shows nothing new, and a Member reads no team", () =>
  Effect.gen(function* () {
    const older = consoleTeamsClient(() => Effect.succeed({ status: 404, body: undefined }));
    assert.isNull(yield* older.accounts);
    assert.isNull(yield* older.summary);
    assert.isNull(yield* older.team);
    const member = consoleTeamsClient(() =>
      Effect.succeed({
        status: 403,
        body: { code: "owner_only", message: "Only the team's owner…", action: "" },
      }),
    );
    assert.isNull(yield* member.team);
    const viewer = consoleTeamsClient(() =>
      Effect.succeed({
        status: 403,
        body: { code: "viewer_read_only", message: "You're a Viewer.", action: "" },
      }),
    );
    const refused = yield* Effect.flip(viewer.removeMember("m_ann"));
    assert.strictEqual(refused.code, "viewer_read_only");
  }),
);
