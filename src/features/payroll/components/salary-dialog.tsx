"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useClearPageDraft, usePageDraft, usePageViewState } from "@/lib/navigation/use-url-state";
import { deleteSalaryAction, setSalaryAction } from "../actions/salary-actions";
import { monthLabel, salaryForMonth, type SalaryEntry } from "../payroll";
import { formatInr } from "./format";

const FORM = "payroll-salary";

/** Open state + draft fields of the Set salary dialog (kept across navigation like other form modals). */
export function useSalaryDialog() {
  const [openFor, setOpenFor] = usePageViewState<string | null>("payroll:salary-for", null);
  const [gross, setGross] = usePageDraft(FORM, "gross", "");
  const [from, setFrom] = usePageDraft(FORM, "from", "");
  const [note, setNote] = usePageDraft(FORM, "note", "");
  const clear = useClearPageDraft(FORM);

  /** Opens it for a person, pre-filled with the salary in force for `month`. */
  const open = (personId: string, history: readonly SalaryEntry[], month: string) => {
    const current = salaryForMonth(history, month);
    setGross(current ? String(current.monthlyGross) : "");
    setFrom(month);
    setNote("");
    setOpenFor(personId);
  };
  const close = () => {
    clear();
    setOpenFor(null);
  };
  return { openFor, open, close, fields: { gross, setGross, from, setFrom, note, setNote } };
}

export type SalaryDialogState = ReturnType<typeof useSalaryDialog>;

export function SalaryDialog({
  state,
  person,
  history,
}: {
  state: SalaryDialogState;
  /** Who it's open for (null → closed). */
  person: { id: string; name: string } | null;
  history: readonly SalaryEntry[];
}) {
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const { gross, setGross, from, setFrom, note, setNote } = state.fields;

  const save = () => {
    if (!person) return;
    startSaving(async () => {
      const res = await setSalaryAction({ userId: person.id, monthlyGross: gross, effectiveFrom: from, note });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Salary saved for ${person.name}`);
      state.close();
      router.refresh();
    });
  };

  const remove = (effectiveFrom: string) => {
    if (!person) return;
    startSaving(async () => {
      const res = await deleteSalaryAction({ userId: person.id, effectiveFrom });
      setConfirmDelete(null);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Salary entry removed");
      router.refresh();
    });
  };

  const newestFirst = [...history].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));

  return (
    <Dialog open={Boolean(person)} onOpenChange={(open) => !open && state.close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Set salary</DialogTitle>
          <DialogDescription>
            {person?.name}: monthly gross from the month you pick onwards. Earlier months keep the salary they had.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="salary-gross">Monthly gross (₹)</Label>
            <Input
              id="salary-gross"
              inputMode="numeric"
              placeholder="e.g. 45000"
              value={gross}
              onChange={(e) => setGross(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="salary-from">Applies from</Label>
            <Input id="salary-from" type="month" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="salary-note">Note (optional)</Label>
            <Input
              id="salary-note"
              placeholder="e.g. Annual appraisal"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {newestFirst.length > 0 && (
            <div className="grid gap-1.5">
              <span className="text-xs font-semibold text-muted-foreground">History</span>
              <ul className="divide-y divide-border/70 rounded-lg border border-border/70 text-xs">
                {newestFirst.map((e) => (
                  <li key={e.effectiveFrom} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-foreground">
                        {formatInr(e.monthlyGross)} <span className="font-normal text-muted-foreground">from {monthLabel(e.effectiveFrom)}</span>
                      </div>
                      {e.note && <div className="truncate text-muted-foreground">{e.note}</div>}
                    </div>
                    {confirmDelete === e.effectiveFrom ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button size="sm" variant="destructive" className="h-7 px-2 text-xs" disabled={saving} onClick={() => remove(e.effectiveFrom)}>
                          Remove
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setConfirmDelete(null)}>
                          Keep
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Remove salary from ${monthLabel(e.effectiveFrom)}`}
                        className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-rose-600"
                        onClick={() => setConfirmDelete(e.effectiveFrom)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={state.close} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !gross.trim() || !from}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save salary
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
