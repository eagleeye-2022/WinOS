"use client";

// Pulse → Team Onboarding → Employees: everyone who joined, with their checklist progress. A row opens
// that person's onboarding.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ROUTES } from "@/constants/routes";
import { PulseTabs, StatusPill } from "@/components/pulse/pulse-ui";
import { useUrlState } from "@/lib/navigation/use-url-state";
import { EMPLOYEE_STATUS_META, employeeCounts, employeeProgress, employeeStatus, formatDateKey } from "../onboarding";
import type { EmployeeOnboardingStatus, OnboardingEmployee, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { CandidateAvatar } from "./onboarding-shared";

type Tab = "all" | "not-started" | "in-progress" | "completed";
const TAB_IDS: Tab[] = ["all", "not-started", "in-progress", "completed"];
const TAB_STATUS: Record<Exclude<Tab, "all">, EmployeeOnboardingStatus> = {
  "not-started": "NOT_STARTED",
  "in-progress": "IN_PROGRESS",
  completed: "COMPLETED",
};

export function employeesHref(tab?: Tab): string {
  return tab && tab !== "all" ? `${ROUTES.pulseOnboardingEmployees}?tab=${tab}` : ROUTES.pulseOnboardingEmployees;
}

export function EmployeesView({ initial }: { initial: OnboardingSnapshot }) {
  const router = useRouter();
  const data = useOnboarding(initial);
  const [tab, setTab] = useUrlState<Tab>("tab", "all", { allowed: TAB_IDS });
  const [search, setSearch] = useUrlState("q", "");
  const counts = employeeCounts(data.employees);
  const q = search.trim().toLowerCase();

  const rows = [...data.employees]
    .filter((e) => tab === "all" || employeeStatus(e) === TAB_STATUS[tab])
    .filter((e) => !q || [e.name, e.employeeCode, e.position, e.department].some((v) => v.toLowerCase().includes(q)))
    .sort((a, b) => b.joinedOn.localeCompare(a.joinedOn));

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-100/70 p-4 dark:bg-background sm:p-6 [&>*]:shrink-0" data-scroll-key="onboarding-employees">
      <div>
        <Link href={ROUTES.pulseOnboarding} className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" />
          Onboarding
        </Link>
        <h1 className="text-xl font-semibold text-foreground">Employees</h1>
        <p className="text-xs text-muted-foreground">New joiners and how far their onboarding has got.</p>
      </div>

      <PulseTabs
        tabs={[
          { id: "all" as Tab, label: "All" },
          { id: "not-started" as Tab, label: "Not Started", count: counts.notStarted },
          { id: "in-progress" as Tab, label: "In Progress" },
          { id: "completed" as Tab, label: "Completed" },
        ].map((t) => ({ label: t.label, count: t.count, active: tab === t.id, onClick: () => setTab(t.id) }))}
      />

      <div className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="border-b px-4 py-3">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, position…"
              className="h-8 w-full rounded-md border border-input bg-background pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-10">Employee</TableHead>
              <TableHead className="h-10">Position</TableHead>
              <TableHead className="h-10">Joined</TableHead>
              <TableHead className="h-10">Progress</TableHead>
              <TableHead className="h-10">Status</TableHead>
              <TableHead className="h-10 text-right" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={6} className="py-12 text-center text-sm text-muted-foreground">
                  {q ? "No employees match this search." : "No employees here."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((e) => <EmployeeRow key={e.id} e={e} onOpen={() => router.push(ROUTES.pulseOnboardingEmployee(e.id))} />)
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function EmployeeRow({ e, onOpen }: { e: OnboardingEmployee; onOpen: () => void }) {
  const p = employeeProgress(e);
  const status = employeeStatus(e);
  const meta = EMPLOYEE_STATUS_META[status];
  return (
    <TableRow onClick={onOpen} className="cursor-pointer">
      <TableCell className="py-2.5">
        <div className="flex items-center gap-3">
          <CandidateAvatar name={e.name} image={e.image} />
          <div className="min-w-0">
            <div className="truncate font-medium text-foreground">{e.name}</div>
            <div className="truncate text-xs text-muted-foreground">{e.employeeCode}</div>
          </div>
        </div>
      </TableCell>
      <TableCell className="py-2.5">
        <div className="text-foreground">{e.position}</div>
        <div className="text-xs text-muted-foreground">{e.department}</div>
      </TableCell>
      <TableCell className="py-2.5 tabular-nums text-foreground">{formatDateKey(e.joinedOn)}</TableCell>
      <TableCell className="py-2.5">
        <div className="flex items-center gap-2">
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${p.percent}%` }} />
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {p.done}/{p.total}
          </span>
        </div>
      </TableCell>
      <TableCell className="py-2.5">
        <StatusPill tone={meta.tone}>{status === "IN_PROGRESS" ? "In Progress" : status === "COMPLETED" ? "Completed" : meta.label}</StatusPill>
      </TableCell>
      <TableCell className="py-2.5 text-right">
        <Button
          type="button"
          size="sm"
          variant={status === "COMPLETED" ? "outline" : "default"}
          className="h-7 px-2.5 text-xs font-semibold"
          onClick={(ev) => {
            ev.stopPropagation();
            onOpen();
          }}
        >
          {status === "COMPLETED" ? "View" : "Continue"}
        </Button>
      </TableCell>
    </TableRow>
  );
}
