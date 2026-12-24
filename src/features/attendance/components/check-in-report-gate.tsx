"use client";

import React, { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { formatShortDate } from "@/features/dsr/reporting";
import { getMyCheckInStatusAction } from "../actions/attendance-actions";

/** checkInAction's refusal when the previous working day's report isn't submitted yet. */
type CheckInResult = { success: boolean; code?: string; reportHref?: string } | { success: false; message: string };

/**
 * The day's first check-in needs the previous working day's report submitted. Every Check-in button
 * (top bar, sidebar switch, reminder, Pulse Home, attendance) goes through this: `requestCheckIn(open)`
 * opens the selfie step only when no report is owed, otherwise the "submit your report" pop-up shows —
 * with just a Submit report button (no "later"). The server checks it again (checkInAction), and
 * `handleRefusal` turns that refusal into the same pop-up. After the report is submitted the top bar
 * opens Check-in (saveDsr redirects with ?checkin=1, see CheckInChip).
 */
export function useCheckInReportGate() {
  const [open, setOpen] = useState(false);
  const [reportHref, setReportHref] = useState("/report");
  const [checking, setChecking] = useState(false);

  const requestCheckIn = useCallback(async (openCapture: () => void) => {
    setChecking(true);
    const status = await getMyCheckInStatusAction().catch(() => null);
    setChecking(false);
    if (status && !status.reportSubmitted) {
      setReportHref(status.reportHref);
      setOpen(true);
      return;
    }
    // Unknown (network hiccup): let them try — the server still refuses while the report is owed.
    openCapture();
  }, []);

  /** True when checkInAction refused for the owed report (the pop-up is now showing). */
  const handleRefusal = useCallback((res: CheckInResult) => {
    if (!res.success && "code" in res && res.code === "REPORT_NOT_SUBMITTED") {
      if ("reportHref" in res && res.reportHref) setReportHref(res.reportHref);
      setOpen(true);
      return true;
    }
    return false;
  }, []);

  const dialog = <ReportRequiredDialog open={open} reportHref={reportHref} onClose={() => setOpen(false)} />;

  return { requestCheckIn, handleRefusal, checking, dialog };
}

function ReportRequiredDialog({ open, reportHref, onClose }: { open: boolean; reportHref: string; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  if (!open || typeof document === "undefined") return null;

  const goToReport = () => {
    onClose();
    router.push(reportHref);
  };
  const [reportPath, reportQuery] = reportHref.split("?");
  const owedDate = new URLSearchParams(reportQuery).get("date");
  // Already on that day's report: the button just closes the pop-up so they can fill it in.
  const onReportPage =
    pathname === reportPath && (!owedDate || new URLSearchParams(window.location.search).get("date") === owedDate);

  // Portalled to <body> so it covers the screen even when opened from the sidebar.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-required-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border bg-card shadow-2xl">
        <div className="px-5 pt-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
            <FileText className="h-5 w-5" />
          </span>
        </div>
        <div className="space-y-1 px-5 pb-5 pt-3">
          <h3 id="report-required-title" className="text-base font-bold text-foreground">
            You haven&apos;t submitted your report
          </h3>
          <p className="text-sm text-muted-foreground">
            Your report for {owedDate ? <strong>{formatShortDate(owedDate)}</strong> : "your previous working day"} is
            still missing. Please submit the report, then check in again.
          </p>
        </div>
        <div className="flex items-center justify-end border-t px-5 py-4">
          <button
            type="button"
            autoFocus
            onClick={onReportPage ? onClose : goToReport}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <FileText className="h-3.5 w-3.5" />
            Submit report
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
