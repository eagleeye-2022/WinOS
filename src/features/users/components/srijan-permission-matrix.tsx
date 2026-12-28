"use client";

import { Fragment, useState, useTransition } from "react";
import { ChevronDown, Crown, Download, Lock, ShieldCheck, User, UserCheck, UserCog } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { usePageViewSet } from "@/lib/navigation/use-url-state";
import {
  COLUMNS,
  LEVEL_LABEL,
  OWNER_LEVEL_LABEL,
  SECTIONS,
  SRIJAN_PERMISSIONS,
  isToggleRow,
  levelsFor,
  type Column,
  type Level,
  type PermissionRow,
  type SrijanMatrix,
} from "@/features/projects/permissions/catalog";
import { updateSrijanPermissionAction } from "@/features/projects/actions/srijan-permission-actions";
import { resetSrijanAccess } from "@/features/projects/permissions/use-srijan-access";

const ROWS = SRIJAN_PERMISSIONS as readonly PermissionRow[];

// Project Owner column hidden for now (its defaults still apply). To bring it back, use COLUMNS here.
// const VISIBLE_COLUMNS = COLUMNS;
const VISIBLE_COLUMNS = COLUMNS.filter((c) => c.key !== "OWNER");

const COLUMN_ICON: Record<Column, typeof User> = { MEMBER: User, OWNER: Crown, MANAGER: UserCheck, RM2: UserCog };
const COLUMN_TONE: Record<Column, string> = {
  MEMBER: "text-sky-600 dark:text-sky-400",
  OWNER: "text-emerald-600 dark:text-emerald-400",
  MANAGER: "text-indigo-600 dark:text-indigo-400",
  RM2: "text-violet-600 dark:text-violet-400",
};
const COLUMN_LABEL = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label])) as Record<Column, string>;

function labelFor(column: Column, level: Level): string {
  return (column === "OWNER" ? OWNER_LEVEL_LABEL : LEVEL_LABEL)[level];
}

/** Settings → Profile Access → Srijan: who can do what in Srijan (rules in projects/permissions/catalog.ts). */
export function SrijanPermissionMatrix({ initialMatrix }: { initialMatrix: SrijanMatrix }) {
  const [matrix, setMatrix] = useState(initialMatrix);
  const [collapsed, setCollapsed] = usePageViewSet<string>("srijan-permissions-collapsed");

  function setCell(rowKey: string, column: Column, level: Level) {
    setMatrix((m) => ({ ...m, [rowKey]: { ...m[rowKey], [column]: level } }));
  }

  function exportCsv() {
    const head = ["Section", "Permission", ...VISIBLE_COLUMNS.map((c) => c.label), "Admin"];
    const lines = ROWS.map((row) => [
      SECTIONS.find((s) => s.key === row.section)?.label ?? row.section,
      row.label,
      ...VISIBLE_COLUMNS.map((c) => {
        const level = matrix[row.key]?.[c.key];
        return level ? labelFor(c.key, level) : "—";
      }),
      "All",
    ]);
    const csv = [head, ...lines].map((cells) => cells.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "srijan-permissions.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-foreground">Srijan Permissions</h2>
          <p className="text-sm text-muted-foreground">
            Manage what each role can see and do in Srijan.
            {/* Project Owner applies only inside the projects a person owns. */}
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
              {VISIBLE_COLUMNS.map((c) => {
                const Icon = COLUMN_ICON[c.key];
                return (
                  <th key={c.key} title={c.hint} className="border-l px-4 py-3 text-center font-semibold">
                    <span className={cn("inline-flex items-center gap-1.5", COLUMN_TONE[c.key])}>
                      <Icon size={14} /> {c.label}
                    </span>
                  </th>
                );
              })}
              <th title="Admins always have full access" className="border-l px-4 py-3 text-center font-semibold">
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <ShieldCheck size={14} /> Admin
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {SECTIONS.map((section) => {
              const rows = ROWS.filter((r) => r.section === section.key);
              const isCollapsed = collapsed.has(section.key);
              return (
                <Fragment key={section.key}>
                  <tr className="border-b bg-muted/20">
                    <td colSpan={VISIBLE_COLUMNS.length + 2} className="px-2 py-2">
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
                        {VISIBLE_COLUMNS.map((c) => (
                          <td key={c.key} className="border-l px-4 py-2.5">
                            <PermissionCell
                              row={row}
                              column={c.key}
                              level={matrix[row.key]?.[c.key]}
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
                            {isToggleRow(row) ? "Allowed" : "All"}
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
        Each person&apos;s column comes from the Role an Admin sets on their profile. Admins always have every permission. Client users keep their own read-only access.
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
  row: PermissionRow;
  column: Column;
  level: Level | undefined;
  onSaved: (level: Level) => void;
}) {
  const [pending, startTransition] = useTransition();
  // The last non-"Not allowed" choice, so switching back on restores it.
  const [lastOn, setLastOn] = useState<Level | null>(level && level !== "NONE" ? level : null);

  if (level === undefined) {
    return <span className="block text-center text-xs text-muted-foreground/60" title="Doesn't apply to project owners">—</span>;
  }

  const options = levelsFor(row, column);
  const onOptions = options.filter((l) => l !== "NONE");
  const canTurnOff = options.includes("NONE");
  const isOn = level !== "NONE";

  function save(next: Level) {
    if (next === level) return;
    const prev = level!;
    onSaved(next);
    if (next !== "NONE") setLastOn(next);
    startTransition(async () => {
      const res = await updateSrijanPermissionAction(row.key, column, next);
      resetSrijanAccess();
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
          aria-label={`${row.label} — ${COLUMN_LABEL[column]}`}
          className="h-5 w-9 [&>span]:h-4 [&>span]:w-4 [&>span[data-state=checked]]:translate-x-4"
          onCheckedChange={(on) => save(on ? lastOn ?? onOptions[0] : "NONE")}
        />
      )}
      {!isOn ? (
        <span className="w-[120px] text-xs text-muted-foreground">Not allowed</span>
      ) : onOptions.length > 1 ? (
        <Select value={level} disabled={pending} onValueChange={(v) => save(v as Level)}>
          <SelectTrigger className="h-8 w-[120px] text-xs">
            <SelectValue>{labelFor(column, level)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {onOptions.map((l) => (
              <SelectItem key={l} value={l} className="text-xs">
                {labelFor(column, l)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span className="w-[120px] text-xs text-foreground">{level === "ALL" ? "Allowed" : labelFor(column, level)}</span>
      )}
    </div>
  );
}
