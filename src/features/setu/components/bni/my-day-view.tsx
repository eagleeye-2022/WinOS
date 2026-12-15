"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowRight, BellRing, CalendarClock, CalendarDays, Clock3, Hourglass, ListTodo, UserRoundX, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { ROUTES } from "@/constants/routes";
import { usePageViewState, useUrlState } from "@/lib/navigation/use-url-state";
import { bniStageOf, isMember } from "../../bni";
import { useBni } from "../../bni-client";
import { LOOKAHEAD_DAYS, MEMBER_121_DAYS, STALE_DAYS, actionCount, myDay, type DayMeeting } from "../../my-day";
import { useSetuStore } from "../../provider";
import type { Deal } from "../../types";
import { formatDate, formatTimeRange, isoDate, relativeDay } from "../../utils";
import { SetuAvatar, SetuButton, attempt } from "../setu-ui";
import { ConvertRefsDialog } from "./bni-referral-dialogs";
import { MemberDialog } from "./member-dialog";
import { ChipPill, SectionCard, SetuShell, StageTag, TAG_TONE, Tag } from "./setu-shell";

type Scope = "mine" | "all";
const SCOPES: Scope[] = ["mine", "all"];

/** Setu → My Day: today's meetings and everything that needs a nudge, for me or the whole team. */
export function MyDayView() {
  const deals = useSetuStore((s) => s.deals);
  const notes = useSetuStore((s) => s.notes);
  const meetings = useSetuStore((s) => s.meetings);
  const me = useSetuStore((s) => s.me);
  const bni = useBni();
  const [scope, setScope] = useUrlState<Scope>("scope", "mine", { allowed: SCOPES });
  const [member, setMember] = usePageViewState<string | null>("SetuMyDay:member", null);
  const [convertFor, setConvertFor] = usePageViewState<string | null>("SetuMyDay:convert", null);
  const today = isoDate(new Date());

  const day = useMemo(() => myDay({ deals, notes, meetings }, scope === "mine" ? me.id : null, today), [deals, notes, meetings, scope, me.id, today]);
  const mineCount = useMemo(() => actionCount(myDay({ deals, notes, meetings }, me.id, today)), [deals, notes, meetings, me.id, today]);
  const needsAction = actionCount(day);
  const convertMember = deals.find((d) => d.id === convertFor);
  const firstName = me.name.split(" ")[0];

  return (
    <SetuShell tab="my-day" title={scope === "mine" ? `${greeting()}, ${firstName}` : "Team's day"} stats={false}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="setu-text-2 text-sm">
          {formatDate(today)} ·{" "}
          {needsAction ? (
            <span className="font-medium text-amber-700 dark:text-amber-300">
              {needsAction} thing{needsAction === 1 ? "" : "s"} need{needsAction === 1 ? "s" : ""} action
            </span>
          ) : (
            "Nothing overdue"
          )}{" "}
          · {day.today.length} meeting{day.today.length === 1 ? "" : "s"} today
        </p>
        <div className="flex items-center gap-2" role="group" aria-label="Whose day">
          <ChipPill active={scope === "mine"} onClick={() => setScope("mine")} label="Mine" count={mineCount || undefined} />
          <ChipPill active={scope === "all"} onClick={() => setScope("all")} label="Whole team" />
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Today's schedule. */}
        <SectionCard
          icon={CalendarDays}
          title="Today's meetings"
          description={scope === "mine" ? "Hosting, attending or on your records" : "Every Setu meeting today"}
          badge={day.today.length ? String(day.today.length) : undefined}
          action={
            <SetuButton size="sm" asChild>
              <Link href={ROUTES.setuMeetingNew}>Schedule</Link>
            </SetuButton>
          }
        >
          {day.today.length === 0 ? <Empty text="No meetings today." /> : <MeetingList items={day.today} today={today} />}
          {day.upcoming.length > 0 && (
            <div className="mt-4">
              <p className="setu-text-2 mb-2 text-xs font-medium">Next {LOOKAHEAD_DAYS} days</p>
              <MeetingList items={day.upcoming.slice(0, 6)} today={today} showDay />
              {day.upcoming.length > 6 && <p className="setu-text-3 mt-2 text-xs">+{day.upcoming.length - 6} more</p>}
            </div>
          )}
        </SectionCard>

        {/* To-dos. */}
        <SectionCard
          icon={ListTodo}
          title="To-dos"
          description={`Overdue, due today and due in the next ${LOOKAHEAD_DAYS} days, then undated`}
          badge={day.todos.length ? String(day.todos.length) : undefined}
        >
          {day.todos.length === 0 ? (
            <Empty text="No open to-dos." />
          ) : (
            <ul className="space-y-1.5">
              {day.todos.slice(0, 12).map((t) => (
                <li key={t.note.id} className="flex items-start gap-3 rounded-lg bg-[var(--setu-well)] px-3 py-2.5">
                  <Checkbox className="mt-0.5" checked={false} onCheckedChange={() => void attempt(bni.toggleTodo(t.note.id), "To-do done")} aria-label={`Mark done: ${t.text}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-snug">{t.text}</p>
                    <p className="setu-text-2 mt-0.5 text-xs">
                      <RecordLink deal={t.deal} tab="tasks" onMember={setMember} className="font-medium">
                        {t.deal.contactName}
                      </RecordLink>
                      {t.deal.company !== t.deal.contactName && ` · ${t.deal.company}`}
                    </p>
                  </div>
                  {t.dueDate && (
                    <Tag className={t.overdue ? "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300" : t.dueToday ? TAG_TONE.amber : TAG_TONE.neutral}>
                      <Clock3 size={11} />
                      {t.overdue ? `Overdue · ${formatDate(t.dueDate)}` : (relativeDay(t.dueDate, today) ?? formatDate(t.dueDate))}
                    </Tag>
                  )}
                </li>
              ))}
              {day.todos.length > 12 && <p className="setu-text-3 pt-1 text-xs">+{day.todos.length - 12} more</p>}
            </ul>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Follow-ups by next-action date. */}
        <SectionCard icon={BellRing} title="Follow-ups due" description={`Prospects whose next action is overdue or due in ${LOOKAHEAD_DAYS} days`} badge={day.followUps.length ? String(day.followUps.length) : undefined}>
          {day.followUps.length === 0 ? (
            <Empty text="No follow-ups due." />
          ) : (
            <ul className="divide-y divide-[var(--setu-line)]">
              {day.followUps.slice(0, 10).map(({ deal, overdue }) => (
                <li key={deal.id} className="flex items-center gap-3 py-2.5">
                  <SetuAvatar name={deal.contactName} />
                  <RecordLink deal={deal} onMember={setMember} className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{deal.contactName}</span>
                    <span className="setu-text-2 block truncate text-xs">{deal.remark || deal.company}</span>
                  </RecordLink>
                  <StageTag stage={bniStageOf(deal)} />
                  <Tag className={overdue ? "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300" : TAG_TONE.amber}>
                    {overdue ? "Overdue" : (relativeDay(deal.dueDate as string, today) ?? formatDate(deal.dueDate as string))}
                  </Tag>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        {/* Deals going quiet. */}
        <SectionCard icon={Hourglass} title="Going quiet" description={`Open prospects with no update for ${STALE_DAYS}+ days`} badge={day.stale.length ? String(day.stale.length) : undefined}>
          {day.stale.length === 0 ? (
            <Empty text="Every open prospect has moved this week." />
          ) : (
            <ul className="divide-y divide-[var(--setu-line)]">
              {day.stale.slice(0, 10).map(({ deal, idleDays }) => (
                <li key={deal.id} className="flex items-center gap-3 py-2.5">
                  <SetuAvatar name={deal.contactName} />
                  <RecordLink deal={deal} onMember={setMember} className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{deal.contactName}</span>
                    <span className="setu-text-2 block truncate text-xs">{scope === "all" ? deal.ownerName : deal.company}</span>
                  </RecordLink>
                  <StageTag stage={bniStageOf(deal)} />
                  <span className="setu-text-2 w-20 text-right text-xs tabular-nums">{idleDays} days idle</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {/* Referrals waiting to reach the pipeline. */}
        <SectionCard icon={ArrowRight} title="Referrals to convert" description="Received, not yet on the pipeline" badge={day.pendingRefs.length ? String(day.pendingRefs.length) : undefined}>
          {day.pendingRefs.length === 0 ? (
            <Empty text="No referrals waiting." />
          ) : (
            <ul className="divide-y divide-[var(--setu-line)]">
              {day.pendingRefs.slice(0, 10).map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2.5">
                  <SetuAvatar name={r.details.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{r.details.name}</p>
                    <p className="setu-text-2 truncate text-xs">
                      From {r.memberName} · {formatDate(r.at)}
                      {r.details.business && ` · ${r.details.business}`}
                    </p>
                  </div>
                  {r.memberId && (
                    <SetuButton size="sm" variant="solid" onClick={() => setConvertFor(r.memberId ?? null)}>
                      <ArrowRight /> Convert
                    </SetuButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        {/* Members nobody has met lately. */}
        <SectionCard
          icon={UserRoundX}
          title="Members due a 121"
          description={`No 121 in ${MEMBER_121_DAYS}+ days and none booked this week`}
          badge={day.membersDue.length ? String(day.membersDue.length) : undefined}
        >
          {day.membersDue.length === 0 ? (
            <Empty text="All caught up with your members." />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {day.membersDue.slice(0, 8).map(({ member: m, idleDays }) => (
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
      </div>

      <MemberDialog memberId={member} onClose={() => setMember(null)} />
      <ConvertRefsDialog open={Boolean(convertMember)} onClose={() => setConvertFor(null)} member={convertMember} />
    </SetuShell>
  );
}

/** A record opens where it lives: members in their 121 dialog, prospects in their workspace. */
function RecordLink({
  deal,
  tab,
  onMember,
  children,
  className,
}: {
  deal: Deal;
  tab?: string;
  onMember: (id: string) => void;
  children: React.ReactNode;
  className?: string;
}) {
  if (isMember(deal)) {
    return (
      <button type="button" onClick={() => onMember(deal.id)} className={cn("text-left hover:text-[var(--setu-accent)]", className)}>
        {children}
      </button>
    );
  }
  return (
    <Link href={tab ? `${ROUTES.setuDeal(deal.id)}?tab=${tab}` : ROUTES.setuDeal(deal.id)} className={cn("hover:text-[var(--setu-accent)]", className)}>
      {children}
    </Link>
  );
}

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-lg bg-[var(--setu-well)] px-6 py-8 text-center">
      <p className="setu-text-2 text-sm">{text}</p>
    </div>
  );
}

function MeetingList({ items, today, showDay }: { items: DayMeeting[]; today: string; showDay?: boolean }) {
  return (
    <ul className="space-y-1.5">
      {items.map(({ meeting: m, deal }) => {
        const online = Boolean(m.link);
        const done = m.status === "COMPLETED";
        return (
          <li key={m.id}>
            <Link href={ROUTES.setuMeeting(m.id)} className="flex items-center gap-3 rounded-lg bg-[var(--setu-well)] px-3 py-2.5 transition-colors hover:bg-[var(--setu-accent-soft)]">
              <span className="w-28 shrink-0 text-xs tabular-nums">
                {showDay && <span className="block font-medium">{relativeDay(m.startAt, today) ?? formatDate(m.startAt)}</span>}
                <span className={cn(showDay ? "setu-text-2" : "font-medium")}>{formatTimeRange(m.startAt, m.endAt)}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{m.title || m.type}</span>
                  {done && <Tag className={TAG_TONE.green}>Done</Tag>}
                </span>
                <span className="setu-text-2 block truncate text-xs">
                  {deal.contactName} · {m.type}
                  {m.hostName && ` · ${m.hostName}`}
                </span>
              </span>
              {online ? <Video size={14} className="setu-text-3 shrink-0" aria-label="Online" /> : <CalendarClock size={14} className="setu-text-3 shrink-0" aria-hidden />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
