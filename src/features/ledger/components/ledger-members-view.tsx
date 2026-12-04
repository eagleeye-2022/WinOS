"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Crown, Loader2, Trash2, UserPlus } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { toast } from "@/components/shared/toast";
import {
  addLedgerMembersAction,
  getLedgerManagerOptionsAction,
  getLedgerMembersAction,
  removeLedgerMemberAction,
  type LedgerPerson,
} from "../actions/ledger-admin-actions";

type MembersState = { owner: LedgerPerson | null; creatorId: string | null; members: LedgerPerson[] };

/** Ledger → Members: the owner plus the managers who can open this ledger. Managers only. */
export function LedgerMembersView({ ledgerCode, onChanged }: { ledgerCode: string; onChanged?: () => void }) {
  const [state, setState] = useState<MembersState | null>(null);
  const [managers, setManagers] = useState<LedgerPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { confirm, ConfirmDialog } = useConfirm();

  const load = useCallback(async () => {
    const [members, options] = await Promise.all([
      getLedgerMembersAction(ledgerCode),
      getLedgerManagerOptionsAction(),
    ]);
    setState(members);
    setManagers(options);
    setLoading(false);
  }, [ledgerCode]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  const addable = useMemo(() => {
    const taken = new Set([state?.owner?.id, ...(state?.members ?? []).map((m) => m.id)]);
    return managers.filter((m) => !taken.has(m.id));
  }, [managers, state]);

  const handleAdd = async () => {
    if (!pick) return;
    setBusy("add");
    const res = await addLedgerMembersAction(ledgerCode, [pick]);
    setBusy(null);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    setPick("");
    toast.success("Member added");
    await load();
    onChanged?.();
  };

  const handleRemove = async (person: LedgerPerson) => {
    const ok = await confirm({
      title: "Remove member?",
      description: `${person.name} will no longer be able to open this ledger. Their tasks and time logs stay.`,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setBusy(person.id);
    const res = await removeLedgerMemberAction(ledgerCode, person.id);
    setBusy(null);
    if (!res.success) {
      toast.error(res.error);
      return;
    }
    toast.success("Member removed");
    await load();
    onChanged?.();
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 size={24} className="animate-spin text-primary" />
      </div>
    );
  }

  if (!state) {
    return <div className="p-6 text-sm text-destructive">Ledger not found.</div>;
  }

  const rows: Array<LedgerPerson & { isOwner: boolean }> = [
    ...(state.owner ? [{ ...state.owner, isOwner: true }] : []),
    ...state.members.map((m) => ({ ...m, isOwner: false })),
  ];

  return (
    <div className="h-full overflow-y-auto p-6" data-scroll-key="ledger-members">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-foreground">Ledger Members</h2>
            <p className="text-xs text-muted-foreground">
              Only the people listed here can open this ledger. Members must be managers.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground"
              aria-label="Manager to add"
            >
              <option value="">{addable.length ? "Select a manager…" : "No managers left to add"}</option>
              {addable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!pick || busy === "add"}
              className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              {busy === "add" ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />}
              Add
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-semibold">Name</th>
                <th className="px-4 py-2 font-semibold">Email</th>
                <th className="px-4 py-2 font-semibold">Role</th>
                <th className="w-12 px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-t border-border">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <UserAvatar userId={p.id} name={p.name} email={p.email} className="h-6 w-6 text-[10px]" />
                      <span className="font-medium text-foreground">{p.name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{p.email}</td>
                  <td className="px-4 py-2.5">
                    {p.isOwner ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                        <Crown size={12} /> Owner
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Member</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {!p.isOwner && (
                      <button
                        type="button"
                        onClick={() => handleRemove(p)}
                        disabled={busy === p.id}
                        className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                        title="Remove from this ledger"
                      >
                        {busy === p.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {ConfirmDialog}
    </div>
  );
}
