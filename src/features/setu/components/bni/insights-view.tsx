"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, BarChart3, CalendarCheck, Download, Handshake, Percent, Trophy, UserRoundX, Users, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/constants/routes";
import { usePageViewState, useUrlState } from "@/lib/navigation/use-url-state";
import { BNI_STAGE_BY_ID } from "../../bni";
import { chapterInsights, monthlyCsvRows, type YearTotals } from "../../chapter-insights";
import { changePct, downloadCsv, toCsv } from "../../insights";
import { useSetuStore } from "../../provider";
import { formatInr, formatInrShort, isoDate } from "../../utils";
import { FilterDropdown, SetuAvatar, SetuButton } from "../setu-ui";
import { MemberDialog } from "./member-dialog";
import { SectionCard, SetuShell } from "./setu-shell";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const COLD_DAYS = 30;

/** Setu → Insights: how the chapter is doing for one calendar year — 121s, referrals, wins. */
export function InsightsView() {
  const deals = useSetuStore((s) => s.deals);
  const notes = useSetuStore((s) => s.notes);
  const meetings = useSetuStore((s) => s.meetings);
  const today = isoDate(new Date());
  const thisYear = today.slice(0, 4);
  const [yearParam, setYear] = useUrlState("year", thisYear);
  const year = /^\d{4}$/.test(yearParam) ? Number(yearParam) : Number(thisYear);
  const [member, setMember] = usePageViewState<string | null>("SetuInsights:member", null);

  const data = useMemo(() => chapterInsights({ deals, notes, meetings }, year, today, COLD_DAYS), [deals, notes, meetings, year, today]);
  const years = data.years.includes(year) ? data.years : [year, ...data.years].sort((a, b) => b - a);

  const exportCsv = () => downloadCsv(`setu-insights-${year}.csv`, toCsv(monthlyCsvRows(data)));
  const pipelineMax = Math.max(1, ...data.stages.map((s) => s.count));
  const lostMax = Math.max(1, ...data.lostReasons.map((r) => r.count));

  return (
    <SetuShell
      tab="insights"
      title="Chapter Insights"
      stats={false}
      actions={
        <>
          <FilterDropdown label="Year" value={String(year)} onChange={setYear} options={years.map((y) => ({ value: String(y), label: String(y) }))} />
          <SetuButton onClick={exportCsv}>
            <Download /> Export CSV
          </SetuButton>
        </>
      }
    >
      {/* Year totals, each with the change vs the year before. */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <YearKpi icon={CalendarCheck} label="121 meetings held" pick={(t) => t.meetings121} cur={data.totals} prev={data.previous} year={year} />
        <YearKpi icon={ArrowDownLeft} label="Refs received" pick={(t) => t.refsReceived} cur={data.totals} prev={data.previous} year={year} />
        <YearKpi icon={ArrowUpRight} label="Refs given" pick={(t) => t.refsGiven} cur={data.totals} prev={data.previous} year={year} />
        <YearKpi icon={Percent} label="Refs converted" pick={(t) => t.conversionRate} cur={data.totals} prev={data.previous} year={year} suffix="%" points />
        <YearKpi icon={Trophy} label="Won value" pick={(t) => t.wonValue} cur={data.totals} prev={data.previous} year={year} money sub={`${data.totals.wonCount} deal${data.totals.wonCount === 1 ? "" : "s"} won`} />
        <YearKpi
          icon={Handshake}
          label="Win rate"
          pick={(t) => t.winRate}
          cur={data.totals}
          prev={data.previous}
          year={year}
          suffix="%"
          points
          sub={`${data.totals.wonCount} won · ${data.totals.lostCount} lost`}
        />
      </div>

      {/* Monthly trends — one measure per chart (small multiples), so every chart has one scale. */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard icon={CalendarCheck} title="121 meetings held per month" description={`${data.totals.meetings121} in ${year}`}>
          <MonthlyBars values={data.monthly.meetings121} year={year} unit="meeting" />
        </SectionCard>
        <SectionCard icon={Trophy} title="Won value per month" description={`${formatInr(data.totals.wonValue)} in ${year}, by close date`}>
          <MonthlyBars values={data.monthly.wonValue} year={year} money />
        </SectionCard>
        <SectionCard icon={ArrowDownLeft} title="Referrals received per month" description={`${data.totals.refsReceived} in ${year}`}>
          <MonthlyBars values={data.monthly.refsReceived} year={year} unit="referral" />
        </SectionCard>
        <SectionCard icon={ArrowUpRight} title="Referrals given per month" description={`${data.totals.refsGiven} in ${year}`}>
          <MonthlyBars values={data.monthly.refsGiven} year={year} unit="referral" />
        </SectionCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Where the pipeline stands right now. */}
        <SectionCard icon={BarChart3} title="Pipeline by stage" description="Prospects in each column today" badge="Now">
          <ul className="space-y-2">
            {data.stages.map((s) => (
              <li key={s.stage} className="flex items-center gap-3 text-sm" title={`${s.label}: ${s.count} · ${formatInr(s.value)}`}>
                <span className="flex w-32 shrink-0 items-center gap-2 truncate text-xs">
                  <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", BNI_STAGE_BY_ID[s.stage].dot)} />
                  {s.label}
                </span>
                <span className="h-4 flex-1 rounded-sm bg-[var(--setu-well)]">
                  {s.count > 0 && <span className="block h-full rounded-r-[4px] bg-primary/80" style={{ width: `${(s.count / pipelineMax) * 100}%` }} />}
                </span>
                <span className="w-8 text-right text-xs font-semibold tabular-nums">{s.count}</span>
                <span className="setu-text-2 w-16 text-right text-xs tabular-nums">{s.value ? formatInrShort(s.value) : "–"}</span>
              </li>
            ))}
          </ul>
        </SectionCard>

        {/* Why deals were lost in the year. */}
        <SectionCard icon={XCircle} title="Why deals were lost" description={`Closed lost in ${year}, by primary reason`}>
          {data.lostReasons.length === 0 ? (
            <Empty text={`No deals lost in ${year}.`} />
          ) : (
            <ul className="space-y-2">
              {data.lostReasons.slice(0, 8).map((r) => (
                <li key={r.reason} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0 truncate text-xs" title={r.reason}>
                    {r.reason}
                  </span>
                  <span className="h-4 flex-1 rounded-sm bg-[var(--setu-well)]">
                    <span className="block h-full rounded-r-[4px] bg-primary/80" style={{ width: `${(r.count / lostMax) * 100}%` }} />
                  </span>
                  <span className="w-8 text-right text-xs font-semibold tabular-nums">{r.count}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Who sends work our way — and what it turned into. */}
        <SectionCard icon={Users} title="Top referrers" description={`Referrals from members in ${year} and the business they closed`}>
          {data.referrers.length === 0 ? (
            <Empty text={`No referrals logged in ${year}.`} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead>
                  <tr className="setu-text-2 border-b border-[var(--setu-line)] text-xs">
                    <th className="py-2 pr-3 font-medium">Member</th>
                    <th className="px-2 py-2 text-right font-medium">Received</th>
                    <th className="px-2 py-2 text-right font-medium">Converted</th>
                    <th className="px-2 py-2 text-right font-medium">Won</th>
                    <th className="px-2 py-2 text-right font-medium">Won value</th>
                    <th className="py-2 pl-2 text-right font-medium">Given</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--setu-line)]">
                  {data.referrers.slice(0, 10).map((r) => (
                    <tr key={r.key}>
                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          disabled={!r.memberId}
                          onClick={() => r.memberId && setMember(r.memberId)}
                          className="flex min-w-0 items-center gap-2 text-left enabled:hover:text-[var(--setu-accent)] disabled:cursor-default"
                        >
                          <SetuAvatar name={r.name} />
                          <span className="truncate font-medium">{r.name}</span>
                        </button>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.received}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.converted}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.won}</td>
                      <td className="px-2 py-2 text-right font-medium tabular-nums">{r.wonValue ? formatInr(r.wonValue) : "–"}</td>
                      <td className="py-2 pl-2 text-right tabular-nums">{r.given}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        {/* Team: who owns what right now. */}
        <SectionCard icon={Handshake} title="Team pipeline" description="Open and won prospects per owner" badge="Now">
          {data.owners.length === 0 ? (
            <Empty text="No prospects yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-left text-sm">
                <thead>
                  <tr className="setu-text-2 border-b border-[var(--setu-line)] text-xs">
                    <th className="py-2 pr-3 font-medium">Owner</th>
                    <th className="px-2 py-2 text-right font-medium">Open</th>
                    <th className="px-2 py-2 text-right font-medium">Open value</th>
                    <th className="px-2 py-2 text-right font-medium">Won</th>
                    <th className="py-2 pl-2 text-right font-medium">Won value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--setu-line)]">
                  {data.owners.map((o) => (
                    <tr key={o.ownerId}>
                      <td className="py-2 pr-3">
                        <span className="flex min-w-0 items-center gap-2">
                          <SetuAvatar name={o.ownerName} />
                          <span className="truncate font-medium">{o.ownerName}</span>
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{o.open}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{o.openValue ? formatInr(o.openValue) : "–"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{o.won}</td>
                      <td className="py-2 pl-2 text-right font-medium tabular-nums">{o.wonValue ? formatInr(o.wonValue) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Relationship health: members nobody has met lately. */}
      <SectionCard
        icon={UserRoundX}
        title="Members due a 121"
        description={`No 121 held in the last ${COLD_DAYS} days`}
        badge={data.coldMembers.length ? String(data.coldMembers.length) : undefined}
        action={
          <Link href={ROUTES.setu121} className="setu-accent-text text-xs font-medium hover:underline">
            All 121s
          </Link>
        }
      >
        {data.coldMembers.length === 0 ? (
          <Empty text={`Every member has had a 121 in the last ${COLD_DAYS} days.`} />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {data.coldMembers.slice(0, 12).map(({ member: m, idleDays }) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMember(m.id)}
                className="flex items-center gap-3 rounded-lg bg-[var(--setu-well)] p-3 text-left transition-colors hover:bg-[var(--setu-accent-soft)]"
              >
                <SetuAvatar name={m.contactName} size="md" className="h-9 w-9 text-sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{m.contactName}</span>
                  <span className="setu-text-2 block text-[11px] tabular-nums">{idleDays === null ? "No 121 yet" : `Last 121 ${idleDays} days ago`}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </SectionCard>

      <MemberDialog memberId={member} onClose={() => setMember(null)} />
    </SetuShell>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-lg bg-[var(--setu-well)] px-6 py-8 text-center">
      <p className="setu-text-2 text-sm">{text}</p>
    </div>
  );
}

/** A year total with its change vs the year before (percentage points for rates). */
function YearKpi({
  icon: Icon,
  label,
  pick,
  cur,
  prev,
  year,
  suffix = "",
  money,
  points,
  sub,
}: {
  icon: React.ElementType;
  label: string;
  pick: (t: YearTotals) => number | null;
  cur: YearTotals;
  prev: YearTotals;
  year: number;
  suffix?: string;
  money?: boolean;
  /** Compare as a difference in points (for percentages) instead of a % change. */
  points?: boolean;
  sub?: string;
}) {
  const c = pick(cur);
  const p = pick(prev);
  const shown = c === null ? "–" : money ? formatInrShort(c) : `${c}${suffix}`;
  let change: string | null = null;
  let up = true;
  if (c !== null && p !== null) {
    if (points) {
      const d = c - p;
      up = d >= 0;
      change = `${d >= 0 ? "+" : ""}${d} pts`;
    } else {
      const pct = changePct(c, p);
      if (pct !== null) {
        up = pct >= 0;
        change = `${pct >= 0 ? "+" : ""}${pct}%`;
      }
    }
  }
  return (
    <div className="min-w-0 rounded-lg border bg-card p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span className="truncate">{label}</span>
        <Icon size={15} className="shrink-0 text-muted-foreground/70" />
      </div>
      <p className="mt-2 text-2xl font-bold leading-none tabular-nums text-foreground" title={money && c !== null ? formatInr(c) : undefined}>
        {shown}
      </p>
      <p className="setu-text-2 mt-2 truncate text-[11px] tabular-nums">
        {change ? (
          <>
            <span className={cn("font-medium", up ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400")}>
              {up ? "▲" : "▼"} {change}
            </span>{" "}
            vs {year - 1}
          </>
        ) : (
          (sub ?? `No ${year - 1} data to compare`)
        )}
        {change && sub ? ` · ${sub}` : ""}
      </p>
    </div>
  );
}

/**
 * 12 monthly bars (Jan…Dec), one hue, 4px rounded tops on a shared baseline. Only the peak is
 * labelled; hovering / focusing any month shows its value.
 */
function MonthlyBars({ values, year, unit, money }: { values: number[]; year: number; unit?: string; money?: boolean }) {
  const max = Math.max(...values);
  const peak = max > 0 ? values.indexOf(max) : -1;
  const fmt = (v: number) => (money ? formatInr(v) : `${v} ${unit}${v === 1 ? "" : "s"}`);
  const short = (v: number) => (money ? formatInrShort(v) : String(v));
  const summary = values.map((v, i) => `${MONTHS[i]} ${fmt(v)}`).join(", ");

  if (max === 0) return <Empty text={`Nothing recorded in ${year}.`} />;

  return (
    <div role="img" aria-label={`${year}: ${summary}`}>
      <div className="flex h-36 items-end gap-[3px] border-b border-[var(--setu-line)] pt-5">
        {values.map((v, i) => (
          <div key={i} tabIndex={0} className="group relative flex h-full flex-1 items-end outline-none" aria-label={`${MONTHS[i]} ${year}: ${fmt(v)}`}>
            {v > 0 && (
              <div
                className="w-full rounded-t-[4px] bg-primary/70 transition-colors group-hover:bg-primary group-focus-visible:bg-primary"
                style={{ height: `${Math.max(2, (v / max) * 100)}%` }}
              />
            )}
            {i === peak && (
              <span
                className="pointer-events-none absolute left-1/2 mb-0.5 -translate-x-1/2 whitespace-nowrap text-[10px] font-semibold tabular-nums text-foreground group-hover:invisible group-focus-visible:invisible"
                style={{ bottom: `${(v / max) * 100}%` }}
              >
                {short(v)}
              </span>
            )}
            <span className="pointer-events-none invisible absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-[11px] text-popover-foreground shadow-sm group-hover:visible group-focus-visible:visible">
              <span className="font-medium">
                {MONTHS[i]} {year}
              </span>{" "}
              · <span className="tabular-nums">{fmt(v)}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="setu-text-3 mt-1 flex gap-[3px] text-center text-[10px]">
        {MONTHS.map((m) => (
          <span key={m} className="flex-1">
            {m[0]}
          </span>
        ))}
      </div>
    </div>
  );
}
