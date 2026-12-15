import type { EnvironmentId, LibraosTeamSummaryRow } from "@t3tools/contracts";
import { plural, part, useGT, useLocale } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { useLibraosTeamsSummary, useSwitchLibraosTeam } from "../../lib/libraosTeamsState";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { formatCreditsUsd } from "./libraosCredits.logic";
import { sortTeamRows, type TeamSort, weeklyUsageTone } from "./libraosTeams.logic";
import { useLibraosTeamWords } from "./useLibraosTeamWords";

/**
 * All teams: one row per account with the person's role, seats, people, this month's spend, the
 * weekly use and what needs attention, those first. A row opens that Team, switching to it.
 */
export function TeamsAllTeams({
  environmentId,
  canOpenTeam,
  onOpenTeam,
  onNewTeam,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly canOpenTeam: boolean;
  readonly onOpenTeam: () => void;
  readonly onNewTeam: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const words = useLibraosTeamWords();
  const summary = useLibraosTeamsSummary(environmentId);
  const { canSwitch, switching, switchTo } = useSwitchLibraosTeam(environmentId);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<TeamSort>("attention");
  const data = summary.data;
  const usd = (amount: number | null) => (amount === null ? "" : formatCreditsUsd(amount, locale));

  const open = async (row: LibraosTeamSummaryRow) => {
    if (row.current) return onOpenTeam();
    if (await switchTo(row)) onOpenTeam();
  };

  if (data === null || data === undefined) {
    return summary.error === null ? null : (
      <p className="text-sm text-muted-foreground">{summary.error}</p>
    );
  }
  const rows = sortTeamRows(data.rows, sort, query);
  const sorts: ReadonlyArray<{ readonly value: TeamSort; readonly label: string }> = [
    { value: "attention", label: gt`Needs attention first` },
    { value: "name", label: gt({ context: "sort teams by" })`Name` },
    { value: "spend", label: gt({ context: "sort teams by" })`Spend` },
  ];
  return (
    <section aria-labelledby="all-teams-heading" className="space-y-3" id="all-teams">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="all-teams-heading" className="font-semibold text-base text-foreground">
          {gt`All teams`}
        </h2>
        <p className="text-sm text-muted-foreground tabular-nums" data-testid="all-teams-totals">
          {gt`${plural({ teams: data.totals.teams }, { one: part`${{ teams: data.totals.teams }} team`, other: part`${{ teams: data.totals.teams }} teams` })} · ${{ spend: usd(data.totals.spendUsd) }} this month`}
          {data.totals.needsAttention > 0
            ? ` · ${gt`${plural({ count: data.totals.needsAttention }, { one: part`${{ count: data.totals.needsAttention }} needs attention`, other: part`${{ count: data.totals.needsAttention }} need attention` })}`}`
            : null}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={gt`Search teams`}
          className="max-w-56"
          placeholder={gt`Search teams`}
          size="sm"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <div role="group" aria-label={gt`Sort teams`} className="flex items-center gap-1">
          {sorts.map((option) => (
            <Button
              key={option.value}
              aria-pressed={sort === option.value}
              size="xs"
              variant={sort === option.value ? "secondary" : "ghost"}
              onClick={() => setSort(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
        {canOpenTeam ? (
          <Button className="ms-auto" size="sm" variant="outline" onClick={onNewTeam}>
            <PlusIcon />
            {gt`New team`}
          </Button>
        ) : null}
      </div>
      <Table data-testid="all-teams-table">
        <TableHeader>
          <TableRow>
            <TableHead>{gt({ context: "column: a LibraOS team's name" })`Team`}</TableHead>
            <TableHead>{gt`Your role`}</TableHead>
            <TableHead>{gt`Seats`}</TableHead>
            <TableHead>{gt`Members`}</TableHead>
            <TableHead className="text-end">{gt`Spend this month`}</TableHead>
            <TableHead>{gt`This week`}</TableHead>
            <TableHead>{gt({ context: "column: what needs attention" })`Status`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.accountId}
              aria-current={row.current ? "true" : undefined}
              className="cursor-pointer"
              data-testid="all-teams-row"
              onClick={() => void open(row)}
            >
              <TableCell>
                <button
                  type="button"
                  className="text-start font-medium text-foreground hover:underline disabled:opacity-60"
                  disabled={!row.current && (!canSwitch || switching !== null)}
                  onClick={(event) => {
                    event.stopPropagation();
                    void open(row);
                  }}
                >
                  {row.name}
                </button>
              </TableCell>
              <TableCell>{words.role(row)}</TableCell>
              <TableCell>
                <span className="tabular-nums">
                  {row.seatsUsed === null
                    ? null
                    : row.seatsIncluded === null
                      ? String(row.seatsUsed)
                      : gt`${{ used: row.seatsUsed }}/${{ included: row.seatsIncluded }}`}
                </span>
              </TableCell>
              <TableCell>
                <span className="tabular-nums">
                  {row.members === null ? null : String(row.members)}
                </span>
                {row.viewers ? (
                  <span className="ms-1 text-muted-foreground">
                    {gt`+ ${plural({ viewers: row.viewers }, { one: part`${{ viewers: row.viewers }} viewer`, other: part`${{ viewers: row.viewers }} viewers` })}`}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="text-end">
                <span className="tabular-nums">{usd(row.spendUsd)}</span>
              </TableCell>
              <TableCell>
                {row.weeklyUsedPercent === null ? null : (
                  <WeeklyBar percent={row.weeklyUsedPercent} />
                )}
              </TableCell>
              <TableCell>
                <span
                  className={cn(
                    row.status === "payment_failed" || row.status === "limit_reached"
                      ? "text-destructive-foreground"
                      : row.status === "overage_on"
                        ? "text-warning-foreground"
                        : "text-muted-foreground",
                  )}
                >
                  {words.status(row.status)}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{gt`No team has that name`}</p>
      ) : null}
    </section>
  );
}

function WeeklyBar({ percent }: { readonly percent: number }) {
  const locale = useLocale();
  const tone = weeklyUsageTone(percent);
  const shown = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(Math.min(percent, 100) / 100);
  return (
    <div className="flex items-center gap-2" data-tone={tone} data-testid="weekly-bar">
      <div aria-hidden className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full",
            tone === "used" ? "bg-destructive" : tone === "warning" ? "bg-warning" : "bg-primary",
          )}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </div>
      <span className="tabular-nums text-muted-foreground">{shown}</span>
    </div>
  );
}
