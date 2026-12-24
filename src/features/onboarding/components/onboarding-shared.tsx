"use client";

// Small pieces shared by the Onboarding screens.

import Link from "next/link";
import { ArrowLeft, Download, Eye, FileText, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import { STATUS_META } from "../onboarding";
import type { CandidateStatus, OfferDocument } from "../types";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

/**
 * A candidate's photo or initials. Candidates aren't WinOS users yet, so this never looks them up in
 * the user directory (a same-named employee's photo would show otherwise).
 */
export function CandidateAvatar({ name, image, size = "md" }: { name: string; image?: string | null; size?: "md" | "lg" }) {
  const box = size === "lg" ? "h-16 w-16 text-lg" : "h-8 w-8 text-xs";
  if (image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={image} alt="" className={cn("shrink-0 rounded-full object-cover", box)} />;
  }
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-full border border-input bg-primary/15 font-bold text-primary", box)}
    >
      {initialsOf(name)}
    </span>
  );
}

export function CandidateStatusPill({ status, className }: { status: CandidateStatus; className?: string }) {
  const meta = STATUS_META[status];
  return (
    <StatusPill tone={meta.tone} className={className}>
      {meta.label}
    </StatusPill>
  );
}

/** Placeholder for steps whose screens come in a later batch of the design. */
export function comingNext(what: string) {
  toast.info(`${what} is in the next set of screens — coming soon.`);
}

/** Loading / missing state for a page that looks a record up in the dummy store. */
export function OnboardingNotFound({ ready, what, backHref, backLabel }: { ready: boolean; what: string; backHref: string; backLabel: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-100/70 p-6 text-center dark:bg-background">
      {ready ? (
        <>
          <p className="text-sm font-medium text-foreground">This {what} doesn&apos;t exist.</p>
          <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
            <ArrowLeft className="h-4 w-4" />
            {backLabel}
          </Link>
        </>
      ) : (
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      )}
    </div>
  );
}

/** One file (offer letter / signed copy) with Preview and Download. `onPreview` overrides opening the file. */
export function OfferFileRow({ doc, meta, onPreview }: { doc: OfferDocument; meta: string; onPreview?: () => void }) {
  const open = (mode: "preview" | "download") => {
    if (mode === "preview" && onPreview) {
      onPreview();
      return;
    }
    if (!doc.url) {
      toast.info("Dummy data — this file isn't stored yet.");
      return;
    }
    if (mode === "preview") window.open(doc.url, "_blank", "noopener,noreferrer");
    else {
      const a = document.createElement("a");
      a.href = doc.url;
      a.download = doc.fileName;
      a.click();
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 sm:flex-row sm:items-center">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">
        <FileText className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{doc.fileName}</p>
        <p className="truncate text-xs text-muted-foreground">{meta}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => open("preview")}>
          <Eye className="h-3.5 w-3.5" />
          Preview
        </Button>
        <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => open("download")}>
          <Download className="h-3.5 w-3.5" />
          Download
        </Button>
      </div>
    </div>
  );
}
