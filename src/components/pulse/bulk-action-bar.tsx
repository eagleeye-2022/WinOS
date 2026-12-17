"use client";

import { Button } from "@/components/ui/button";

/** Shown above a Pulse request table while rows are selected: Clear / Reject / Approve. */
export function BulkActionBar({
  count,
  busy,
  onClear,
  onApprove,
  onReject,
}: {
  count: number;
  busy: boolean;
  onClear: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs dark:border-blue-500/30 dark:bg-blue-500/10">
      <span className="font-semibold text-foreground">{count} pending request(s) selected</span>
      <div className="flex items-center gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClear} className="h-8 text-xs">
          Clear
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onReject}
          className="h-8 text-xs border-red-200 text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 dark:border-red-900 dark:text-red-300"
        >
          Reject
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={onApprove}
          className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
        >
          {busy ? "Working…" : "Approve"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Runs one approve / reject per id, one after another (each server action re-checks permission
 * and status), and returns "<name>: <message>" for the ones that failed.
 */
export async function runBulkDecision(
  ids: string[],
  act: (id: string) => Promise<{ success: boolean; message?: string }>,
  nameOf: (id: string) => string
): Promise<string[]> {
  const failures: string[] = [];
  for (const id of ids) {
    try {
      const res = await act(id);
      if (!res.success) failures.push(`${nameOf(id)}: ${res.message ?? "Couldn't update."}`);
    } catch {
      failures.push(`${nameOf(id)}: Something went wrong.`);
    }
  }
  return failures;
}
