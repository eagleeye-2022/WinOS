"use client";

import { Fragment, useState, useTransition } from "react";
import { ChevronDown, Download, Lock, ShieldCheck, User, UserCheck, UserCog } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { usePageViewSet } from "@/lib/navigation/use-url-state";
import {
  PULSE_COLUMNS,
  PULSE_LEVEL_LABEL,
  PULSE_PERMISSIONS,
  PULSE_SECTIONS,
  type PulseColumn,
  type PulseLevel,
  type PulseMatrix,
  type PulsePermissionRow,
} from "@/features/pulse-permissions/catalog";
import { updatePulsePermissionAction } from "@/features/pulse-permissions/actions";

const ROWS = PULSE_PERMISSIONS as readonly PulsePermissionRow[];

const COLUMN_ICON: Record<PulseColumn, typeof User> = {
  MEMBER: User,
  RM1: UserCheck,
  RM2: UserCog,
};
const COLUMN_TONE: Record<PulseColumn, string> = {
  MEMBER: "text-sky-600 dark:text-sky-400",
  RM1: "text-indigo-600 dark:text-indigo-400",
  RM2: "text-violet-600 dark:text-violet-400",
};

/** Settings → Profile Access → Pulse: who can do what in Pulse (rules in pulse-permissions/catalog.ts). */
export function PulsePermissionMatrix({ initialMatrix }: { initialMatrix: PulseMatrix }) {
  const [matrix, setMatrix] = useState(initialMatrix);
  const [collapsed, setCollapsed] = usePageViewSet<string>("pulse-permissions-collapsed");

  function setCell(rowKey: string, column: PulseColumn, level: PulseLevel) {
    setMatrix((m) => ({ ...m, [rowKey]: { ...m[rowKey], [column]: level } }));
  }

  function exportCsv() {
    const head = ["Section", "Permission", ...PULSE_COLUMNS.map((c) => c.label), "Admin"];
    const lines = ROWS.map((row) => [
      PULSE_SECTIONS.find((s) => s.key === row.section)?.label ?? row.section,
      row.label,
      ...PULSE_COLUMNS.map((c) => {
        const level = matrix[row.key]?.[c.key];
        return level ? PULSE_LEVEL_LABEL[level] : "—";
      }),
      "All",
    ]);
    const csv = [head, ...lines].map((cells) => cells.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "pulse-permissions.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-foreground">Pulse Permissions</h2>
          <p className="text-sm text-muted-foreground">
            Manage what each role can see and do in Pulse. Self = only their own records; Team = theirs and everyone who
            reports to them (directly or indirectly), plus people with no reporting manager; All = everyone.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv}>
          <Download size={14} className="mr-1.5" /> Export Permissions
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/40">
              <th className="w-[34%] px-4 py-3 text-left font-semibold text-foreground">Permissions</th>
              {PULSE_COLUMNS.map((c) => {
                const Icon = COLUMN_ICON[c.key];
                return (
                  <th key={c.key} title={c.hint} className="border-l px-4 py-3 text-center font-semibold">
                    <span className={cn("inline-flex items-center gap-1.5", COLUMN_TONE[c.key])}>
                      <Icon size={14} /> {c.label}
                    </span>
                  </th>
                );
              })}
              <th
                title="Admins (profile role Admin or Portal Owner) always have full access"
                className="border-l px-4 py-3 text-center font-semibold"
              >
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <ShieldCheck size={14} /> Admin
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {PULSE_SECTIONS.map((section) => {
              const rows = ROWS.filter((r) => r.section === section.key);
              const isCollapsed = collapsed.has(section.key);
              return (
                <Fragment key={section.key}>
                  <tr className="border-b bg-muted/20">
                    <td colSpan={PULSE_COLUMNS.length + 2} className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsed((prev) => {
                            const next = new Set(prev);
                            if (next.has(section.key)) next.delete(section.key);
                            else next.add(section.key);
                            return next;
                          })
                        }
                        className="flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-foreground hover:bg-accent/50"
                      >
                        <ChevronDown size={14} className={cn("transition-transform", isCollapsed && "-rotate-90")} />
                        {section.label}
                      </button>
                    </td>
                  </tr>
                  {!isCollapsed &&
                    rows.map((row) => (
                      <tr key={row.key} className="border-b last:border-b-0 hover:bg-muted/10">
                        <td className="px-4 py-2.5">
                          <div className="text-foreground">{row.label}</div>
                          {row.hint && <div className="text-xs text-muted-foreground">{row.hint}</div>}
                        </td>
                        {PULSE_COLUMNS.map((c) => (
                          <td key={c.key} className="border-l px-4 py-2.5">
                            <PermissionCell
                              row={row}
                              column={c.key}
                              level={matrix[row.key]?.[c.key] ?? row.defaults[c.key]}
                              onSaved={(level) => setCell(row.key, c.key, level)}
                            />
                          </td>
                        ))}
                        <td className="border-l px-4 py-2.5 text-center">
                          <span
                            title="Admins always have full access"
                            className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-400"
                          >
                            <Lock size={11} />
                            {row.levels.includes("TEAM") ? "All" : "Allowed"}
                          </span>
                        </td>
                      </tr>
                    ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Each person&apos;s column comes from the Role an Admin sets on their profile. Their reporting lines decide whose
        records &quot;Team&quot; covers. A member&apos;s primary or secondary reporting manager can approve a request, in any
        order. Admins (profile role Admin or Portal Owner) always have every permission. Leave steps routed to a Department
        Head or HR Admin keep their own approvers.
      </p>
    </div>
  );
}

function PermissionCell({
  row,
  column,
  level,
  onSaved,
}: {
  row: PulsePermissionRow;
  column: PulseColumn;
  level: PulseLevel;
  onSaved: (level: PulseLevel) => void;
}) {
  const [pending, startTransition] = useTransition();
  // The last non-"Not allowed" choice, so switching back on restores it.
  const [lastOn, setLastOn] = useState<PulseLevel | null>(level !== "NONE" ? level : null);

  const options = row.levels;
  const onOptions = options.filter((l) => l !== "NONE");
  const canTurnOff = options.includes("NONE");
  const isOn = level !== "NONE";

  function save(next: PulseLevel) {
    if (next === level) return;
    const prev = level;
    onSaved(next);
    if (next !== "NONE") setLastOn(next);
    startTransition(async () => {
      const res = await updatePulsePermissionAction(row.key, column, next);
      if (!res.success) {
        onSaved(prev);
        toast.error(res.error);
      }
    });
  }

  return (
    <div className={cn("flex items-center justify-center gap-2", pending && "opacity-60")}>
      {canTurnOff && (
        <Switch
          checked={isOn}
          disabled={pending}
          aria-label={`${row.label} — ${column.toLowerCase()}`}
          className="h-5 w-9 [&>span]:h-4 [&>span]:w-4 [&>span[data-state=checked]]:translate-x-4"
          onCheckedChange={(on) => save(on ? lastOn ?? onOptions[0] : "NONE")}
        />
      )}
      {!isOn ? (
        <span className="w-[120px] text-xs text-muted-foreground">Not allowed</span>
      ) : onOptions.length > 1 ? (
        <Select value={level} disabled={pending} onValueChange={(v) => save(v as PulseLevel)}>
          <SelectTrigger className="h-8 w-[120px] text-xs">
            <SelectValue>{PULSE_LEVEL_LABEL[level]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {onOptions.map((l) => (
              <SelectItem key={l} value={l} className="text-xs">
                {PULSE_LEVEL_LABEL[l]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span className="w-[120px] text-xs text-foreground">{level === "ALL" ? "Allowed" : PULSE_LEVEL_LABEL[level]}</span>
      )}
    </div>
  );
}
