"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PayrollSummary } from "../payroll";
import { formatDays, formatInr } from "./format";

/** How someone's net pay is worked out: the formula, then the same formula with their numbers. */
export function NetPayDialog({
  person,
  summary,
  onClose,
}: {
  person: { name: string } | null;
  summary: PayrollSummary | null;
  onClose: () => void;
}) {
  const pay = summary?.pay ?? null;
  const d = summary?.payDays;

  return (
    <Dialog open={Boolean(person && pay)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Net pay</DialogTitle>
          <DialogDescription>
            {person?.name} · {summary?.label}
            {summary?.status === "RUNNING" && " · counted up to today"}
          </DialogDescription>
        </DialogHeader>

        {pay && d && (
          <div className="grid gap-4 text-sm">
            <section className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">Formula</h3>
              <Fraction top="Net Rate × (Present Days + Paid Leave + FL − Sandwich)" bottom="Working Days (Total Days − Rest Days)" />
            </section>

            <section className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">With values</h3>
              <Fraction
                top={`${formatInr(pay.gross)} × (${formatDays(d.present)} + ${formatDays(d.paidLeave)} + ${formatDays(d.festivalLeave)} − ${d.sandwich})`}
                bottom={`${d.workingDays} (${d.totalDays} − ${d.restDays})`}
              />
            </section>

            <dl className="divide-y rounded-lg border">
              <Row label="Net Rate (monthly salary)" value={formatInr(pay.gross)} />
              <Row label="Present Days" value={formatDays(d.present)} />
              <Row label="Paid Leave" value={formatDays(d.paidLeave)} />
              <Row label="FL (festival holidays)" value={formatDays(d.festivalLeave)} />
              <Row label="Sandwich (off days next to an absence)" value={String(d.sandwich)} />
              <Row label="Working Days (holidays included)" value={String(d.workingDays)} />
            </dl>

            <div className="flex items-center justify-between rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
              <span className="font-medium text-foreground">{summary?.status === "CLOSED" ? "Net Pay" : "Net Pay (so far)"}</span>
              <span className="text-xl font-semibold tabular-nums text-primary">{formatInr(pay.net)}</span>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Fraction({ top, bottom }: { top: string; bottom: string }) {
  return (
    <div className="rounded-lg border bg-muted/40 px-3 py-3 text-center font-medium tabular-nums text-foreground">
      <div className="border-b border-foreground/40 pb-1.5">{top}</div>
      <div className="pt-1.5">{bottom}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between px-4 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
