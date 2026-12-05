"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  Loader2,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { PageTitle } from "@/components/shared/page-header";
import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { toast } from "@/components/shared/toast";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import { AnchoredPopover } from "@/features/projects/components/popover-portal";
import { normalizeDueDate } from "@/features/whyfi/constants";
import {
  createLedgerAction,
  deleteLedgerAction,
  getLedgerManagerOptionsAction,
  getLedgersAction,
  updateLedgerAction,
  type LedgerPerson,
  type LedgerSummary,
} from "../actions/ledger-admin-actions";
import { LEDGER_STATUSES, LEDGER_STATUS_LABELS, ledgerPath, type LedgerStatus } from "../constants";

const PRIORITIES = ["None", "Low", "Medium", "High"] as const;

/** Field styles of Srijan's Add New Project drawer. */
const LABEL_CLASS = "text-xs font-semibold text-muted-foreground";
const INPUT_CLASS =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary";

/** Same three tabs as Srijan's All Projects: Active / Inactive (On Hold + Archived) / Completed. */
type ListTab = "ACTIVE" | "INACTIVE" | "COMPLETED";
const tabOf = (s: LedgerStatus): ListTab =>
  s === "ACTIVE" ? "ACTIVE" : s === "COMPLETED" ? "COMPLETED" : "INACTIVE";

type SortField = "code" | "name" | "startDate" | "deadline" | "owner" | "loggedHours";
type SortDir = "asc" | "desc";

type FormState = {
  name: string;
  description: string;
  status: LedgerStatus;
  priority: string;
  startDate: string;
  deadline: string;
  ownerId: string;
  memberIds: string[];
};

const EMPTY_FORM: FormState = {
  name: "",
  description: "",
  status: "ACTIVE",
  priority: "None",
  startDate: "",
  deadline: "",
  ownerId: "",
  memberIds: [],
};

/** "YYYY-MM-DD" or "DD/MM/YYYY" → "DD/MM/YYYY" for display; "" when empty. */
function showDate(raw: string): string {
  const iso = normalizeDueDate(raw);
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** "HH:MM" → minutes, for sorting by logged time. */
const hhmmMinutes = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** 3-dots trigger + menu portaled to <body> (same as Srijan's All Projects row menu). */
function RowActionsMenu({
  isOpen,
  onToggle,
  onClose,
  children,
}: {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        className={`p-1 transition-colors rounded hover:bg-accent ${
          isOpen ? "text-primary bg-accent" : "text-muted-foreground hover:text-foreground"
        }`}
        title="More Actions"
      >
        <MoreVertical size={14} />
      </button>
      <AnchoredPopover anchorRef={triggerRef} isOpen={isOpen} onClose={onClose} align="right" className="w-48 py-1 text-left">
        {children}
      </AnchoredPopover>
    </>
  );
}

/** Ledger home, in the look of Srijan's All Projects: every ledger the manager owns or is a member of. */
export function LedgerListView() {
  const [ledgers, setLedgers] = useState<LedgerSummary[]>([]);
  const [managers, setManagers] = useState<LedgerPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = usePageViewState("LedgerListView:query", "");
  const [activeTab, setActiveTab] = usePageViewState<ListTab>("LedgerListView:tab", "ACTIVE");
  const [sortField, setSortField] = usePageViewState<SortField | null>("LedgerListView:sortField", null);
  const [sortDir, setSortDir] = usePageViewState<SortDir>("LedgerListView:sortDir", "asc");
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<LedgerSummary | "new" | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const { confirm, ConfirmDialog } = useConfirm();

  const load = useCallback(async () => {
    const [list, options] = await Promise.all([getLedgersAction(), getLedgerManagerOptionsAction()]);
    setLedgers(list);
    setManagers(options);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const c: Record<ListTab, number> = { ACTIVE: 0, INACTIVE: 0, COMPLETED: 0 };
    for (const l of ledgers) c[tabOf(l.status)]++;
    return c;
  }, [ledgers]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = ledgers.filter(
      (l) =>
        tabOf(l.status) === activeTab &&
        (!q ||
          l.name.toLowerCase().includes(q) ||
          l.code.toLowerCase().includes(q) ||
          (l.owner?.name || "").toLowerCase().includes(q))
    );
    if (!sortField) return rows;
    const key = (l: LedgerSummary): string | number => {
      switch (sortField) {
        case "code":
          return Number(l.code.replace(/\D/g, "")) || 0;
        case "name":
          return l.name.toLowerCase();
        case "startDate":
          return normalizeDueDate(l.startDate) || "9999";
        case "deadline":
          return normalizeDueDate(l.deadline) || "9999";
        case "owner":
          return (l.owner?.name || "").toLowerCase();
        case "loggedHours":
          return hhmmMinutes(l.loggedHours);
      }
    };
    const dir = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : 0));
  }, [ledgers, query, activeTab, sortField, sortDir]);

  const toggleSort = (field: SortField) => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir("asc");
    } else if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortField(null);
      setSortDir("asc");
    }
  };

  const hasActiveFilters = query.trim() !== "" || sortField !== null;
  const handleResetFilters = () => {
    setQuery("");
    setSortField(null);
    setSortDir("asc");
  };

  const handleCopyLink = (code: string) => {
    navigator.clipboard.writeText(`${window.location.origin}${ledgerPath(code)}`);
    setCopiedId(code);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleExportCSV = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const headers = "ID,Name,Owner,Status,Hours,StartDate,Deadline,Members\n";
    const rows = visible
      .map((l) =>
        [
          l.code,
          l.name,
          l.owner?.name || "",
          LEDGER_STATUS_LABELS[l.status],
          l.loggedHours,
          showDate(l.startDate),
          showDate(l.deadline),
          l.members.map((m) => m.name).join("; "),
        ]
          .map(esc)
          .join(",")
      )
      .join("\n");
    const blob = new Blob([headers + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ledgers-export-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openNew = () => {
    setForm(EMPTY_FORM);
    setEditing("new");
  };

  const openEdit = (l: LedgerSummary) => {
    setForm({
      name: l.name,
      description: l.description,
      status: l.status,
      priority: l.priority,
      startDate: normalizeDueDate(l.startDate),
      deadline: normalizeDueDate(l.deadline),
      ownerId: l.owner?.id || "",
      memberIds: l.members.map((m) => m.id),
    });
    setEditing(l);
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Give the ledger a name.");
      return;
    }
    if (form.startDate && form.deadline && form.deadline < form.startDate) {
      toast.error("The deadline can't be before the start date.");
      return;
    }
    setSaving(true);
    const input = {
      name: form.name,
      description: form.description,
      status: form.status,
      priority: form.priority,
      startDate: form.startDate,
      deadline: form.deadline,
      ownerId: form.ownerId || undefined,
    };
    const res =
      editing === "new"
        ? await createLedgerAction({ ...input, memberIds: form.memberIds })
        : await updateLedgerAction((editing as LedgerSummary).code, input);
    setSaving(false);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success(editing === "new" ? "Ledger created" : "Ledger updated");
    setEditing(null);
    await load();
  };

  const handleDelete = async (l: LedgerSummary) => {
    const ok = await confirm({
      title: "Delete ledger?",
      description: `Delete "${l.name}" (${l.code}) with all its tasks, time logs and documents? This cannot be undone.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await deleteLedgerAction(l.code);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Ledger deleted");
    await load();
  };

  const toggleMember = (id: string) =>
    setForm((f) => ({
      ...f,
      memberIds: f.memberIds.includes(id) ? f.memberIds.filter((m) => m !== id) : [...f.memberIds, id],
    }));

  const tabButton = (tab: ListTab, label: string) => (
    <button
      type="button"
      onClick={() => setActiveTab(tab)}
      className={`pb-1 transition-colors relative border-b-2 flex items-center gap-1.5 ${
        activeTab === tab
          ? "text-primary border-primary font-bold"
          : "text-muted-foreground hover:text-foreground border-transparent"
      }`}
    >
      <span>{label}</span>
      <span className="text-xs opacity-75 font-mono">({counts[tab]})</span>
    </button>
  );

  const sortHeader = (field: SortField, label: string) => {
    const isSorted = sortField === field;
    return (
      <th className="py-2 px-2.5 border-r whitespace-nowrap text-center align-middle">
        <button
          type="button"
          onClick={() => toggleSort(field)}
          className={`inline-flex items-center gap-1 hover:text-foreground transition-colors group cursor-pointer ${
            isSorted ? "text-primary font-bold" : "text-muted-foreground"
          }`}
          title={`Sort by ${label}`}
        >
          <span>{label}</span>
          {isSorted ? (
            sortDir === "asc" ? (
              <ArrowUp size={11} className="text-primary shrink-0" />
            ) : (
              <ArrowDown size={11} className="text-primary shrink-0" />
            )
          ) : (
            <ArrowUpDown size={11} className="text-muted-foreground/40 group-hover:text-muted-foreground shrink-0 transition-colors" />
          )}
        </button>
      </th>
    );
  };

  const dateCell = (raw: string) => {
    const shown = showDate(raw);
    return (
      <span className="flex items-center justify-center gap-1.5 px-2 py-1 text-xs">
        <Calendar size={13} className="text-muted-foreground shrink-0" />
        <span className={shown ? "font-medium text-foreground" : "text-muted-foreground/70 italic"}>
          {shown || "Not set"}
        </span>
      </span>
    );
  };

  return (
    <div className="flex flex-col h-full min-w-0 bg-background text-foreground overflow-hidden relative">
      {/* Top bar: title & action button */}
      <div className="flex flex-col gap-3.5 border-b px-6 py-4 bg-background">
        <div className="flex items-center justify-between">
          <PageTitle>All Ledgers</PageTitle>
          <button
            type="button"
            onClick={openNew}
            className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 transition-colors"
          >
            <Plus size={16} /> Add New Ledger
          </button>
        </div>
      </div>

      {/* Toolbar: Active | Inactive | Completed — Search, Reset, Options */}
      <div className="flex flex-wrap items-center justify-between border-b px-6 py-2.5 bg-background gap-3 relative">
        <div className="flex items-center gap-6 text-xs font-semibold">
          {tabButton("ACTIVE", "Active Ledgers")}
          {tabButton("INACTIVE", "Inactive")}
          {tabButton("COMPLETED", "Completed Ledgers")}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex items-center">
            <Search size={14} className="absolute left-2.5 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              placeholder="Search ledgers..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="rounded-md border border-input bg-background pl-8 pr-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-primary w-52 transition-all"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 text-muted-foreground hover:text-foreground"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 rounded bg-muted hover:bg-accent px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
              title="Reset search & sort"
            >
              <RotateCw size={11} /> Reset
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowOptionsMenu(!showOptionsMenu)}
              className={`p-1.5 border border-input hover:bg-accent rounded-md transition-colors ${
                showOptionsMenu ? "bg-accent text-foreground ring-1 ring-primary/40" : "text-muted-foreground hover:text-foreground"
              }`}
              title="More Options"
            >
              <MoreHorizontal size={15} />
            </button>
            {showOptionsMenu && (
              <div className="absolute right-0 top-full mt-1.5 z-40 w-44 rounded-md border bg-popover py-1 shadow-lg text-xs space-y-0.5 animate-in fade-in duration-150">
                <button
                  type="button"
                  onClick={() => {
                    handleExportCSV();
                    setShowOptionsMenu(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-accent text-left text-foreground font-medium"
                >
                  <Download size={13} /> Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowOptionsMenu(false);
                    void load();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-accent text-left text-foreground font-medium"
                >
                  <RotateCw size={13} /> Refresh List
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 min-w-0 overflow-x-auto overflow-y-auto dsm-columns-scrollbar" data-scroll-key="ledger-list">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center space-y-3">
            <Loader2 size={28} className="animate-spin text-primary" />
            <p className="text-xs text-muted-foreground font-medium">Fetching ledgers…</p>
          </div>
        ) : (
          <table className="table-auto w-max min-w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-30 bg-background shadow-[0_1px_0_var(--border)]">
              <tr className="border-b bg-muted/40 text-muted-foreground font-medium text-center">
                {sortHeader("code", "Ledger ID")}
                {sortHeader("name", "Ledger Name")}
                {sortHeader("startDate", "Start Date")}
                {sortHeader("deadline", "Deadline")}
                {sortHeader("owner", "Ledger Owner")}
                <th className="py-2 px-2.5 border-r whitespace-nowrap text-center align-middle">Members</th>
                <th className="py-2 px-2.5 border-r whitespace-nowrap text-center align-middle">Tasks</th>
                {sortHeader("loggedHours", "Logged Hours")}
                <th className="py-2.5 px-2 text-center align-middle">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-muted-foreground">
                    {ledgers.length === 0
                      ? "No ledgers yet. Click “Add New Ledger” to create the first one."
                      : "No ledgers found matching current filter."}
                  </td>
                </tr>
              ) : (
                visible.map((l) => (
                  <tr key={l.id} className="hover:bg-accent/30 transition-colors group">
                    <td className="py-3 px-3 border-r text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Link href={ledgerPath(l.code)} className="hover:text-primary hover:underline transition-colors">
                          {l.code}
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleCopyLink(l.code)}
                          className="p-1 text-muted-foreground hover:text-primary transition-colors rounded opacity-0 group-hover:opacity-100"
                          title="Copy Ledger Link"
                        >
                          {copiedId === l.code ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-3 border-r text-center">
                      <div className="w-64 mx-auto text-center">
                        <Link
                          href={ledgerPath(l.code)}
                          title={l.name}
                          className="font-semibold text-foreground hover:text-primary hover:underline transition-colors whitespace-normal break-words"
                        >
                          {l.name}
                        </Link>
                        {l.description && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground" title={l.description}>
                            {l.description}
                          </p>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 border-r text-center">{dateCell(l.startDate)}</td>
                    <td className="py-3 px-3 border-r text-center">{dateCell(l.deadline)}</td>
                    <td className="py-3 px-3 border-r text-center">
                      {l.owner ? (
                        <div className="flex items-center justify-center gap-1.5">
                          <UserAvatar
                            userId={l.owner.id}
                            name={l.owner.name}
                            email={l.owner.email}
                            className="h-6 w-6 text-[10px]"
                          />
                          <span className="font-medium text-foreground whitespace-nowrap">
                            <UserName userId={l.owner.id} name={l.owner.name}>
                              {l.owner.name}
                            </UserName>
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground/70 italic">Unassigned</span>
                      )}
                    </td>
                    <td className="py-3 px-3 border-r text-center">
                      <div className="flex justify-center -space-x-1.5">
                        {l.members.slice(0, 5).map((m) => (
                          <UserAvatar
                            key={m.id}
                            userId={m.id}
                            name={m.name}
                            email={m.email}
                            title={m.name}
                            className="h-6 w-6 text-[10px] ring-2 ring-background"
                          />
                        ))}
                        {l.members.length > 5 && (
                          <span className="pl-2.5 text-[11px] text-muted-foreground">+{l.members.length - 5}</span>
                        )}
                        {l.members.length === 0 && <span className="text-muted-foreground/70 italic">None</span>}
                      </div>
                    </td>
                    <td className="py-3 px-3 border-r text-center whitespace-nowrap">
                      <span className="font-semibold text-foreground">{l.doneTasks}</span>
                      <span className="text-muted-foreground">/{l.totalTasks} done</span>
                    </td>
                    <td className="py-3 px-3 border-r text-center">
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        <Clock size={12} className="text-muted-foreground" /> {l.loggedHours}
                      </span>
                    </td>
                    <td className="py-3 px-2 text-center">
                      <div className="flex items-center justify-center">
                        <RowActionsMenu
                          isOpen={openRowMenuId === l.id}
                          onToggle={() => setOpenRowMenuId((v) => (v === l.id ? null : l.id))}
                          onClose={() => setOpenRowMenuId((v) => (v === l.id ? null : v))}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setOpenRowMenuId(null);
                              handleCopyLink(l.code);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-accent text-left text-foreground font-medium"
                          >
                            <Copy size={12} /> Copy Link
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenRowMenuId(null);
                              openEdit(l);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-accent text-left text-foreground font-medium"
                          >
                            <Pencil size={12} /> Edit Details
                          </button>
                          {l.isOwner && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenRowMenuId(null);
                                void handleDelete(l);
                              }}
                              className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-accent text-left text-destructive font-medium"
                            >
                              <Trash2 size={12} /> Delete Ledger
                            </button>
                          )}
                        </RowActionsMenu>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Create / edit drawer (same shell as Srijan's Add New Project drawer) */}
      {editing !== null && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-xs transition-opacity duration-200"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !saving) setEditing(null);
          }}
        >
          <div className="relative flex h-full w-full max-w-2xl flex-col bg-background shadow-2xl animate-in slide-in-from-right duration-300">
            {/* Drawer header */}
            <div className="flex items-center justify-between border-b px-6 py-4">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-foreground">
                  {editing === "new" ? "Add New Ledger" : "Edit Ledger Details"}
                </h2>
                {editing !== "new" && (
                  <span className="font-mono text-xs font-semibold text-muted-foreground bg-muted px-2 py-0.5 rounded">
                    {editing.code}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => !saving && setEditing(null)}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* Drawer body */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSave();
              }}
              className="flex-1 overflow-y-auto px-6 py-5 space-y-5 text-sm"
            >
              <div className="space-y-1.5">
                <label htmlFor="ledger-name" className={LABEL_CLASS}>
                  Ledger Name <span className="text-destructive">*</span>
                </label>
                <input
                  id="ledger-name"
                  type="text"
                  value={form.name}
                  maxLength={120}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Enter Ledger Name (e.g. Office Expenses, Vendor Payments...)"
                  className={INPUT_CLASS}
                  autoFocus
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ledger-desc" className={LABEL_CLASS}>
                  Description
                </label>
                <textarea
                  id="ledger-desc"
                  value={form.description}
                  rows={4}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="What is this ledger for?"
                  className={`${INPUT_CLASS} resize-y`}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="ledger-owner" className={LABEL_CLASS}>
                    Ledger Owner
                  </label>
                  <select
                    id="ledger-owner"
                    value={form.ownerId}
                    onChange={(e) => setForm((f) => ({ ...f, ownerId: e.target.value }))}
                    className={INPUT_CLASS}
                  >
                    <option value="">{editing === "new" ? "Me" : "Keep current owner"}</option>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ledger-status" className={LABEL_CLASS}>
                    Status
                  </label>
                  <select
                    id="ledger-status"
                    value={form.status}
                    onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as LedgerStatus }))}
                    className={INPUT_CLASS}
                  >
                    {LEDGER_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {LEDGER_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ledger-start" className={LABEL_CLASS}>
                    Start Date
                  </label>
                  <input
                    id="ledger-start"
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ledger-deadline" className={LABEL_CLASS}>
                    Deadline
                  </label>
                  <input
                    id="ledger-deadline"
                    type="date"
                    value={form.deadline}
                    min={form.startDate || undefined}
                    onChange={(e) => setForm((f) => ({ ...f, deadline: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="ledger-priority" className={LABEL_CLASS}>
                    Priority
                  </label>
                  <select
                    id="ledger-priority"
                    value={form.priority}
                    onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                    className={INPUT_CLASS}
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {editing === "new" && (
                <div className="space-y-1.5">
                  <label className={LABEL_CLASS}>Ledger Members (managers)</label>
                  <div className="rounded-md border border-input">
                    {managers.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-muted-foreground">No other managers.</p>
                    ) : (
                      <div className="max-h-64 divide-y divide-border overflow-y-auto">
                        {managers.map((m) => (
                          <label
                            key={m.id}
                            className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs hover:bg-accent/40"
                          >
                            <input
                              type="checkbox"
                              checked={form.memberIds.includes(m.id)}
                              onChange={() => toggleMember(m.id)}
                              className="h-3.5 w-3.5 rounded border-input"
                            />
                            <UserAvatar userId={m.id} name={m.name} email={m.email} className="h-6 w-6 text-[10px]" />
                            <span className="font-medium text-foreground">{m.name}</span>
                            <span className="ml-auto text-muted-foreground">{m.email}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {form.memberIds.length} selected · you can add or remove members later in the ledger.
                  </p>
                </div>
              )}

              {/* Form actions footer */}
              <div className="flex items-center gap-3 pt-3 pb-4 border-t">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-1.5 rounded-md bg-primary px-6 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-sm disabled:opacity-50"
                >
                  {saving && <Loader2 size={13} className="animate-spin" />}
                  {saving
                    ? editing === "new"
                      ? "Adding..."
                      : "Saving..."
                    : editing === "new"
                      ? "Add"
                      : "Save Changes"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  disabled={saving}
                  className="rounded-md border border-input bg-background px-6 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {ConfirmDialog}
    </div>
  );
}
