"use client";

// Pulse → Team Onboarding → Candidates: status tabs, search + department + "joining soon" filters,
// one table, and the next step for each candidate right on its row. Filters live in the URL so Back
// and the Onboarding home's counts land on the same view.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, CalendarCheck, ChevronLeft, ChevronRight, Search, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ROUTES } from "@/constants/routes";
import { PulseTabs } from "@/components/pulse/pulse-ui";
import { useUrlState } from "@/lib/navigation/use-url-state";
import {
  candidateCounts,
  formatDateKey,
  isActiveCandidate,
  isJoiningSoon,
  JOINING_SOON_DAYS,
  nextAction,
  relativeDays,
  type NextActionKind,
} from "../onboarding";
import type { Candidate, CandidateStatus, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { CandidateAvatar, CandidateStatusPill } from "./onboarding-shared";
import { ConvertToEmployeeDialog, RecordResponseDialog } from "./candidate-dialogs";

type Tab = "all" | "draft" | "sent" | "accepted" | "declined" | "archived";
type SortKey = "name" | "offered" | "joining";

const TAB_IDS: Tab[] = ["all", "draft", "sent", "accepted", "declined", "archived"];
type SortId = "name" | "name-desc" | "offered" | "offered-desc" | "joining" | "joining-desc";
const SORT_IDS: SortId[] = ["name", "name-desc", "offered", "offered-desc", "joining", "joining-desc"];
const PAGE_SIZE = 10;

const TAB_FILTER: Record<Tab, (c: Candidate) => boolean> = {
  all: isActiveCandidate,
  draft: (c) => c.status === "DRAFT",
  sent: (c) => c.status === "OFFER_SENT",
  accepted: (c) => c.status === "ACCEPTED",
  declined: (c) => c.status === "DECLINED",
  archived: (c) => c.status === "JOINED" || c.status === "CLOSED",
};

/** Link to the list with a tab / the "joining soon" filter applied (used by the Onboarding home). */
export function candidatesHref({ tab, soon }: { tab?: Tab; soon?: boolean }): string {
  const p = new URLSearchParams();
  if (tab && tab !== "all") p.set("tab", tab);
  if (soon) p.set("soon", "1");
  const qs = p.toString();
  return qs ? `${ROUTES.pulseOnboardingCandidates}?${qs}` : ROUTES.pulseOnboardingCandidates;
}

const STATUS_ORDER: Record<CandidateStatus, number> = { OFFER_SENT: 0, ACCEPTED: 1, DRAFT: 2, DECLINED: 3, JOINED: 4, CLOSED: 5 };

export function CandidatesView({ initial, todayKey, viewerName }: { initial: OnboardingSnapshot; todayKey: string; viewerName: string }) {
  const router = useRouter();
  const data = useOnboarding(initial);
  const list = data.candidates;
  const [tab, setTab] = useUrlState<Tab>("tab", "all", { allowed: TAB_IDS });
  const [search, setSearch] = useUrlState("q", "");
  const [dept, setDept] = useUrlState("dept", "all");
  const [soon, setSoon] = useUrlState("soon", "");
  const [sort, setSort] = useUrlState<SortId>("sort", "offered-desc", { allowed: SORT_IDS });
  const [pageRaw, setPage] = useUrlState("page", "1");
  const [responding, setResponding] = useState<Candidate | null>(null);
  const [joining, setJoining] = useState<Candidate | null>(null);

  const counts = candidateCounts(list, todayKey);
  const departments = [...new Set(list.map((c) => c.offer.department))].sort();
  const q = search.trim().toLowerCase();

  const filtered = list
    .filter(TAB_FILTER[tab])
    .filter((c) => dept === "all" || c.offer.department === dept)
    .filter((c) => !soon || isJoiningSoon(c, todayKey))
    .filter((c) => !q || [c.name, c.email, c.phone, c.offer.position].some((v) => v.toLowerCase().includes(q)));

  const [sortKey, desc] = [sort.replace("-desc", "") as SortKey, sort.endsWith("-desc")];
  const sorted = [...filtered].sort((a, b) => {
    let r = 0;
    if (sortKey === "name") r = a.name.localeCompare(b.name);
    else {
      const av = sortKey === "offered" ? a.offeredOn : a.offer.expectedJoining;
      const bv = sortKey === "offered" ? b.offeredOn : b.offer.expectedJoining;
      // Blank dates always last, whichever way it's sorted.
      if (!av || !bv) return av ? -1 : bv ? 1 : STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      r = av.localeCompare(bv);
    }
    return desc ? -r : r;
  });

  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(pageRaw) || 1), pages);
  const shown = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const filtersOn = Boolean(q || dept !== "all" || soon);

  const toggleSort = (key: SortKey) => {
    setSort((sortKey === key && !desc ? `${key}-desc` : key) as SortId);
    setPage("1");
  };
  const resetFilters = () => {
    setSearch("");
    setDept("all");
    setSoon("");
    setPage("1");
  };

  const runAction = (kind: NextActionKind, c: Candidate) => {
    if (kind === "record-response") setResponding(c);
    else if (kind === "mark-joined") setJoining(c);
    else router.push(ROUTES.pulseOnboardingSendOffer(c.id));
  };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "all", label: "All Active" },
    { id: "draft", label: "Draft", count: counts.draft },
    { id: "sent", label: "Offer Sent", count: counts.offerSent },
    { id: "accepted", label: "Accepted" },
    { id: "declined", label: "Declined" },
    { id: "archived", label: "Joined / Closed" },
  ];

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-candidates">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link href={ROUTES.pulseOnboarding} className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" />
            Onboarding
          </Link>
          <h1 className="text-xl font-semibold text-foreground">Candidates</h1>
          <p className="text-xs text-muted-foreground">Selected candidates, their offer letters and joining dates.</p>
        </div>
        <Button asChild size="sm" className="h-8 gap-1.5 text-xs font-semibold">
          <Link href={ROUTES.pulseOnboardingNewCandidate}>
            <UserPlus className="h-3.5 w-3.5" />
            Add Candidate
          </Link>
        </Button>
      </div>

      <PulseTabs
        tabs={tabs.map((t) => ({
          label: t.label,
          // Draft / Offer Sent show a count bubble: they're the ones waiting on HR or the candidate.
          count: t.count,
          active: tab === t.id,
          onClick: () => {
            setTab(t.id);
            setPage("1");
          },
        }))}
      />

      <div className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {/* Filters */}
        <div className="flex flex-col gap-2 border-b px-4 py-3 lg:flex-row lg:items-center">
          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage("1");
              }}
              placeholder="Search name, email, phone or position…"
              className="h-8 w-full rounded-md border border-input bg-background pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <Select
            value={dept}
            onValueChange={(v) => {
              setDept(v);
              setPage("1");
            }}
          >
            <SelectTrigger aria-label="Department" className="h-8 w-full text-xs lg:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">
                All departments
              </SelectItem>
              {departments.map((d) => (
                <SelectItem key={d} value={d} className="text-xs">
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <button
            type="button"
            onClick={() => {
              setSoon(soon ? "" : "1");
              setPage("1");
            }}
            aria-pressed={Boolean(soon)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors",
              soon
                ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "border-input bg-background text-muted-foreground hover:text-foreground"
            )}
          >
            <CalendarCheck className="h-3.5 w-3.5" />
            Joining in {JOINING_SOON_DAYS} days
            {counts.joiningSoon > 0 && <span className="tabular-nums">({counts.joiningSoon})</span>}
          </button>
          {filtersOn && (
            <button type="button" onClick={resetFilters} className="inline-flex h-8 items-center gap-1 px-2 text-xs font-medium text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" />
              Clear filters
            </button>
          )}
        </div>

        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <SortHead label="Candidate" active={sortKey === "name"} desc={desc} onClick={() => toggleSort("name")} />
              <TableHead className="h-10">Position</TableHead>
              <SortHead label="Offered On" active={sortKey === "offered"} desc={desc} onClick={() => toggleSort("offered")} />
              <SortHead label="Expected Joining" active={sortKey === "joining"} desc={desc} onClick={() => toggleSort("joining")} />
              <TableHead className="h-10">Status</TableHead>
              <TableHead className="h-10 text-right">Next Step</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={6} className="py-12 text-center text-sm text-muted-foreground">
                  {filtersOn ? (
                    <>
                      No candidates match these filters.{" "}
                      <button type="button" onClick={resetFilters} className="font-semibold text-primary hover:underline">
                        Clear filters
                      </button>
                    </>
                  ) : (
                    "No candidates here."
                  )}
                </TableCell>
              </TableRow>
            ) : (
              shown.map((c) => {
                const action = nextAction(c.status);
                const joiningKey = c.offer.expectedJoining;
                return (
                  <TableRow key={c.id} onClick={() => router.push(ROUTES.pulseOnboardingCandidate(c.id))} className="cursor-pointer">
                    <TableCell className="py-2.5">
                      <div className="flex items-center gap-3">
                        <CandidateAvatar name={c.name} image={c.image} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{c.name}</div>
                          <div className="truncate text-xs text-muted-foreground">{c.email}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-2.5">
                      <div className="text-foreground">{c.offer.position}</div>
                      <div className="text-xs text-muted-foreground">{c.offer.department}</div>
                    </TableCell>
                    <TableCell className="py-2.5 tabular-nums text-foreground">{c.offeredOn ? formatDateKey(c.offeredOn) : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="py-2.5 tabular-nums">
                      {joiningKey ? (
                        <>
                          <div className="text-foreground">{formatDateKey(joiningKey)}</div>
                          {(c.status === "ACCEPTED" || c.status === "OFFER_SENT") && (
                            <div className={cn("text-xs", isJoiningSoon(c, todayKey) ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                              {relativeDays(joiningKey, todayKey)}
                            </div>
                          )}
                        </>
                      ) : c.status === "JOINED" && c.joinedOn ? (
                        <div className="text-xs text-muted-foreground">Joined {formatDateKey(c.joinedOn)}</div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="py-2.5">
                      <CandidateStatusPill status={c.status} />
                    </TableCell>
                    <TableCell className="py-2.5 text-right">
                      {action ? (
                        <Button
                          type="button"
                          size="sm"
                          variant={action.kind === "mark-joined" ? "default" : "outline"}
                          className="h-7 px-2.5 text-xs font-semibold"
                          onClick={(e) => {
                            e.stopPropagation();
                            runAction(action.kind, c);
                          }}
                        >
                          {action.label}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>

        {/* Footer: count + pages */}
        <div className="flex items-center justify-between gap-3 border-t px-4 py-2.5 text-xs text-muted-foreground">
          <span>
            {sorted.length === 0
              ? "0 candidates"
              : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, sorted.length)} of ${sorted.length}`}
          </span>
          {pages > 1 && (
            <div className="flex items-center gap-1">
              <PageButton label="Previous page" disabled={page === 1} onClick={() => setPage(String(page - 1))}>
                <ChevronLeft className="h-3.5 w-3.5" />
              </PageButton>
              {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                <PageButton key={n} label={`Page ${n}`} active={n === page} onClick={() => setPage(String(n))}>
                  {n}
                </PageButton>
              ))}
              <PageButton label="Next page" disabled={page === pages} onClick={() => setPage(String(page + 1))}>
                <ChevronRight className="h-3.5 w-3.5" />
              </PageButton>
            </div>
          )}
        </div>
      </div>

      <RecordResponseDialog candidate={responding} viewerName={viewerName} todayKey={todayKey} onClose={() => setResponding(null)} onSaved={data.saveCandidate} />
      <ConvertToEmployeeDialog
        candidate={joining}
        viewerName={viewerName}
        todayKey={todayKey}
        managers={data.managers}
        takenCodes={data.employees.map((e) => e.employeeCode)}
        takenWorkEmails={data.employees.map((e) => e.workEmail)}
        onClose={() => setJoining(null)}
        onConverted={(candidate, employee) => {
          data.convert(candidate, employee);
          setJoining(null);
          router.push(ROUTES.pulseOnboardingEmployee(employee.id));
        }}
      />
    </div>
  );
}

function SortHead({ label, active, desc, onClick }: { label: string; active: boolean; desc: boolean; onClick: () => void }) {
  const Icon = !active ? ArrowUpDown : desc ? ArrowDown : ArrowUp;
  return (
    <TableHead className="h-10" aria-sort={active ? (desc ? "descending" : "ascending") : undefined}>
      <button type="button" onClick={onClick} className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground")}>
        {label}
        <Icon className="h-3 w-3" />
      </button>
    </TableHead>
  );
}

function PageButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-7 min-w-7 items-center justify-center rounded-md border px-2 text-xs font-medium tabular-nums transition-colors disabled:opacity-40",
        active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-muted"
      )}
    >
      {children}
    </button>
  );
}
