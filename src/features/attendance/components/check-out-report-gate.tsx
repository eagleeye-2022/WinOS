"use client";

import React, { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { FileText, X } from "lucide-react";
import { getMyCheckInStatusAction } from "../actions/attendance-actions";

/** checkOutAction's refusal when today's report isn't submitted yet. */
type CheckOutResult = { success: boolean; code?: string } | { success: false; message: string; code?: string };

/**
 * Check-out needs today's end-of-day report submitted. Every Check-out button (top bar, sidebar
 * switch, Pulse Home, attendance) goes through this: `requestCheckOut(open)` opens the selfie step
 * only once the report is in, otherwise the "submit your report" popup shows. The server checks it
 * again (checkOutAction), and `handleRefusal` turns that refusal into the same popup.
 */
export function useCheckOutReportGate() {
  const [open, setOpen] = useState(false);
  const [reportHref, setReportHref] = useState("/report");
  const [checking, setChecking] = useState(false);

  const requestCheckOut = useCallback(async (openCapture: () => void) => {
    setChecking(true);
    const status = await getMyCheckInStatusAction().catch(() => null);
    setChecking(false);
    if (status) setReportHref(status.reportHref);
    if (status && !status.reportSubmitted) {
      setOpen(true);
      return;
    }
    // Unknown (network hiccup): let them try — the server still refuses without the report.
    openCapture();
  }, []);

  /** True when checkOutAction refused for the missing report (the popup is now showing). */
  const handleRefusal = useCallback((res: CheckOutResult) => {
    if (!res.success && "code" in res && res.code === "REPORT_NOT_SUBMITTED") {
      setOpen(true);
      return true;
    }
    return false;
  }, []);

  const dialog = <ReportRequiredDialog open={open} reportHref={reportHref} onClose={() => setOpen(false)} />;

  return { requestCheckOut, handleRefusal, checking, dialog };
}

function ReportRequiredDialog({ open, reportHref, onClose }: { open: boolean; reportHref: string; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  if (!open || typeof document === "undefined") return null;

  const goToReport = () => {
    onClose();
    if (pathname !== reportHref) router.push(reportHref);
  };

  // Portalled to <body> so it covers the screen even when opened from the sidebar.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-required-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-200"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
            <FileText className="h-5 w-5" />
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-1 px-5 pb-5 pt-3">
          <h3 id="report-required-title" className="text-base font-bold text-foreground">
            You haven&apos;t submitted your report
          </h3>
          <p className="text-sm text-muted-foreground">
            Submit the report for the day you checked in before checking out. Check-out opens as soon as it&apos;s
            submitted.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted"
          >
            Not now
          </button>
          <button
            type="button"
            autoFocus
            onClick={goToReport}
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
