import Link from "next/link";
import { CheckCircle2, ClipboardCheck, ListChecks, AlertTriangle, ChevronRight, CalendarOff } from "lucide-react";
import { cn, toTitleCase } from "@/lib/utils";
import { teamDotColor } from "@/lib/team-colors";
import { ROUTES } from "@/constants/routes";
import { SendReminderButton } from "./send-reminder-button";
import { DayBadgeChip } from "./day-badge-chip";
import { MEMBER_DAY_BADGE_LABEL } from "../day-badge";
import type { TeamGroup, MemberSubmissionCard, MemberLeaveInfo } from "../queries";
import { isFullDayLeave, leavePartLabel } from "../leave-utils";
import { getInitials } from "@/lib/avatar";
import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";

// Department dot color cycles: blue, blue, green, amber

// Deterministic avatar gradient per user, cycling through a small palette
const AVATAR_GRADIENTS = [
  "from-primary/25 to-primary/10 text-primary",
  "from-violet-400/25 dark:from-violet-400/20 to-violet-400/10 text-violet-600 dark:text-violet-300",
  "from-sky-400/25 dark:from-sky-400/20 to-sky-400/10 text-sky-600 dark:text-sky-300",
  "from-rose-400/25 dark:from-rose-400/20 to-rose-400/10 text-rose-600 dark:text-rose-300",
  "from-amber-400/25 dark:from-amber-400/20 to-amber-400/10 text-amber-700 dark:text-amber-300",
] as const;

function avatarGradientFor(userId: string) {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = userId.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

function displayNameOf(card: Pick<MemberSubmissionCard, "name" | "email">) {
  const raw = card.name ?? card.email.split("@")[0];
  return toTitleCase(raw);
}

// ── Submitted member card ─────────────────────────────────────────────────────

function SubmittedCard({ card, selectedDateStr }: { card: MemberSubmissionCard; selectedDateStr?: string }) {
  let timeStr: string | null = null;
  let isOnTime = true;

  if (card.submittedAt) {
    timeStr = new Date(card.submittedAt).toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
    // On time through the whole 10:10 minute (the card shows minutes only); Delayed from 10:11.
    const cutoff = new Date(card.submittedAt);
    cutoff.setHours(10, 10, 59, 999);
    isOnTime = new Date(card.submittedAt) <= cutoff;
  }

  const displayName = displayNameOf(card);
  const initials = getInitials(displayName);
  const isReviewed = card.status === "REVIEWED";
  const gradient = avatarGradientFor(card.userId);
  const href = selectedDateStr ? `${ROUTES.dsmMember(card.userId)}?date=${selectedDateStr}` : ROUTES.dsmMember(card.userId);

  return (
    <Link
      href={href}
      className={cn(
        "group relative flex min-h-[104px] shrink-0 flex-col rounded-xl border bg-card p-3 shadow-2xs",
        "transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
      )}
    >
      {/* Top row: avatar + name & time (left) | status badges (right) */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar
            userId={card.userId}
            name={card.name}
            email={card.email}
            image={card.image}
            title=""
            className={cn(
              "h-8.5 w-8.5 text-xs font-bold ring-1 ring-border dark:ring-white/10",
              !card.image && "bg-gradient-to-br",
              !card.image && gradient
            )}
          >
            {initials}
          </UserAvatar>
          <div className="flex flex-col min-w-0">
            <p className="truncate text-sm font-semibold leading-tight text-foreground">
              <UserName userId={card.userId} name={card.name} email={card.email}>
                {displayName}
              </UserName>
            </p>
            {timeStr && (
              <span className="mt-0.5 text-xs text-muted-foreground">
                {timeStr}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {timeStr && (
            <span
              className={cn(
                "rounded-full border bg-transparent px-2 py-0.5 text-xs font-semibold shadow-2xs",
                isOnTime
                  ? "border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
                  : "border-rose-500/50 text-rose-600 dark:text-rose-400"
              )}
            >
              {isOnTime ? "On Time" : "Delayed"}
            </span>
          )}
          {card.leave && <LeavePill leave={card.leave} />}
        </div>
      </div>

      {card.todayTasks.length > 0 && (
        <div className="mt-2.5 pt-2 border-t border-border/50">
          {/* "Today's Task" and the Reviewed chip always share one line. */}
          <div className="flex items-center justify-between gap-1">
            <p className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <ListChecks size={11} /> Today&apos;s Task
            </p>
            {isReviewed && <ReviewedChip card={card} />}
          </div>
          <ul className="space-y-0.5 pt-1.5">
            {card.todayTasks.slice(0, 3).map((task, i) => {
              const p = task.managerPriority ?? task.priority;
              return (
                <li key={i} className="flex items-center justify-between gap-1 text-xs text-foreground/80">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="mt-0.5 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />
                    <span className="line-clamp-1 leading-snug">{task.text}</span>
                  </div>
                  {p && (
                    <span className="shrink-0 rounded px-1.5 py-0.5 text-xs font-bold bg-primary/10 text-primary border border-primary/20">
                      {p}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {card.todayTasks.length === 0 && (
        <div className="mt-2.5 pt-2 border-t border-border/50 flex items-center justify-between">
          {isReviewed ? (
            <ReviewedChip card={card} />
          ) : (
            <span />
          )}
          <span className="text-xs font-medium text-muted-foreground group-hover:text-foreground flex items-center gap-0.5">
            Add Task <ChevronRight size={13} />
          </span>
        </div>
      )}
    </Link>
  );
}

// ── Reviewed chip ─────────────────────────────────────────────────────────────

/**
 * "Reviewed by RM" (the reporting manager's name in the tooltip) — or "Self reviewed" when the member
 * reviewed their own DSM. Short, so it stays on the "Today's Task" line.
 */
function ReviewedChip({ card }: { card: MemberSubmissionCard }) {
  const self = !!card.reviewedBy?.self;
  const reviewer = card.reviewedBy ? displayNameOf(card.reviewedBy) : null;
  const label = self ? "Self reviewed" : "Reviewed by RM";
  return (
    <span
      title={self ? label : reviewer ? `Reviewed by ${reviewer}` : label}
      className={cn(
        "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border bg-transparent px-2 text-xs font-semibold shadow-2xs",
        self
          ? "border-amber-500/50 text-amber-600 dark:text-amber-400"
          : "border-indigo-500/50 text-indigo-600 dark:text-indigo-400"
      )}
    >
      <ClipboardCheck size={11} className="shrink-0" />
      <span>{label}</span>
    </span>
  );
}

// ── Leave pill ────────────────────────────────────────────────────────────────

/** "Casual Leave" / "Sick Leave · First half", amber while the request is still pending. */
function LeavePill({ leave }: { leave: MemberLeaveInfo }) {
  const part = leavePartLabel(leave);
  const pending = leave.status === "PENDING";
  return (
    <span
      title={`${leave.typeName}${part ? ` (${part})` : ""}${pending ? " — awaiting approval" : ""}`}
      className={cn(
        "max-w-[130px] shrink-0 truncate rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        pending
          ? "border-amber-500/50 text-amber-700 dark:text-amber-300"
          : "border-sky-500/50 text-sky-700 dark:text-sky-300"
      )}
    >
      {pending ? "Leave pending" : part ? `Leave · ${part}` : leave.typeName}
    </span>
  );
}

// ── Pending member card ───────────────────────────────────────────────────────

function PendingMemberCard({ card, teamId, selectedDateStr }: { card: MemberSubmissionCard; teamId: string; selectedDateStr?: string }) {
  const displayName = displayNameOf(card);
  const initials = getInitials(displayName);
  const href = selectedDateStr ? `${ROUTES.dsmMember(card.userId)}?date=${selectedDateStr}` : ROUTES.dsmMember(card.userId);
  const onFullDayLeave = isFullDayLeave(card.leave);

  return (
    <Link
      href={href}
      className={cn(
        "group relative flex min-h-[104px] shrink-0 flex-col justify-between rounded-xl border border-dashed p-3 transition-all duration-200 hover:border-foreground/30 hover:bg-muted/30 hover:shadow-md cursor-pointer",
        onFullDayLeave ? "border-sky-500/40 bg-sky-500/[0.04]" : "border-border bg-transparent"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <UserAvatar
            userId={card.userId}
            name={card.name}
            email={card.email}
            image={card.image}
            title=""
            className="h-8.5 w-8.5 bg-muted text-muted-foreground text-xs font-bold ring-1 ring-border"
          >
            {initials}
          </UserAvatar>
          <div className="flex flex-col min-w-0">
            <p className="truncate text-sm font-semibold leading-tight text-foreground group-hover:text-primary transition-colors">
              <UserName userId={card.userId} name={card.name} email={card.email}>
                {displayName}
              </UserName>
            </p>
            {card.dayBadge ? (
              <span
                className={cn(
                  "mt-0.5 flex items-center gap-1 text-xs font-medium",
                  card.dayBadge === "ABSENT" ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground"
                )}
              >
                {card.dayBadge === "ON_LEAVE" && <CalendarOff size={10} />}
                {MEMBER_DAY_BADGE_LABEL[card.dayBadge]}
              </span>
            ) : onFullDayLeave ? (
              <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-sky-700 dark:text-sky-300">
                <CalendarOff size={10} /> On Leave
              </span>
            ) : (
              <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <AlertTriangle size={10} /> {card.status === "MISSED" ? "Missed" : "Not Submitted"}
              </span>
            )}
          </div>
        </div>
        {card.leave && <LeavePill leave={card.leave} />}
      </div>
      <div className="mt-2.5 pt-2 border-t border-border/50 flex items-center justify-between">
        {/* Nobody to remind on their day off, on leave, or once they're absent — a badge instead. */}
        {card.dayBadge ? (
          <DayBadgeChip badge={card.dayBadge} />
        ) : onFullDayLeave ? (
          <span />
        ) : (
          <SendReminderButton userId={card.userId} teamId={teamId} />
        )}
        <span className="text-xs font-medium text-muted-foreground group-hover:text-foreground flex items-center gap-0.5">
          Add Task <ChevronRight size={13} />
        </span>
      </div>
    </Link>
  );
}

// ── Team column ───────────────────────────────────────────────────────────────

type Props = { group: TeamGroup; colorIndex?: number; selectedDateStr?: string };

export function TeamColumn({ group, colorIndex = 0, selectedDateStr }: Props) {
  const allSubmitted = group.submittedCount === group.totalMembers && group.totalMembers > 0;
  const dotColor = teamDotColor(group.teamName, colorIndex);

  return (
    // Drag its right edge to resize (TableColumnResizer).
    <div
      data-resizable-col
      data-col-key={`dsm-team-${group.teamId}`}
      className="flex h-full min-h-[420px] flex-1 min-w-[230px] max-w-[440px] flex-col gap-2.5"
    >
      {/* Column header (fixed) */}
      <div className="flex shrink-0 items-center gap-2 pr-2">
        <span className={cn("h-2.5 w-2.5 rounded-full", dotColor)} />
        <span className="text-sm font-bold truncate">{group.teamName}</span>
        {allSubmitted ? (
          <span className="ml-auto flex items-center gap-1 flex-nowrap rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
            <CheckCircle2 size={11} /> All Submitted
          </span>
        ) : (
          <span className="ml-auto text-xs text-muted-foreground font-semibold">
            {group.submittedCount}/{group.totalMembers}
          </span>
        )}
      </div>

      {/* Member cards (internal scroll — keeps the column height fixed) */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1.5 dsm-columns-scrollbar">
        {group.members.map((card) => {
          const isSubmitted =
            card.status === "SUBMITTED" ||
            card.status === "PENDING_REVIEW" ||
            card.status === "REVIEWED";

          return isSubmitted ? (
            <SubmittedCard key={card.userId} card={card} selectedDateStr={selectedDateStr} />
          ) : (
            <PendingMemberCard key={card.userId} card={card} teamId={group.teamId} selectedDateStr={selectedDateStr} />
          );
        })}

        {group.totalMembers === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 p-6 text-center">
            <p className="text-xs text-muted-foreground">No Members Yet</p>
          </div>
        )}
      </div>
    </div>
  );
}
