"use client";

// Employee onboarding → Documents → one document: the file on the left (images with zoom / rotate,
// PDFs in the browser's viewer), details and HR actions on the right (verify, ask for re-upload,
// replace, download), and Previous / Next to go through the list without going back.

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Maximize2,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Upload,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PulseCard, StatusPill } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import { applyDocuments, askReupload, DOCUMENT_STATUS_META, formatDateTime, formatFileSize, isReceived, verifyDocument } from "../onboarding";
import type { EmployeeDocument, OnboardingSnapshot } from "../types";
import { isLiveFile, useOnboarding } from "../data/mock-store";
import { OnboardingNotFound } from "./onboarding-shared";
import { StepShell } from "./step-shell";
import { useOnboardingLinks } from "./onboarding-mode";
import { ReuploadDialog, useDocumentPicker } from "./document-dialogs";

export function DocumentViewerView({ initial, employeeId, documentId, viewerName }: { initial: OnboardingSnapshot; employeeId: string; documentId: string; viewerName: string }) {
  const data = useOnboarding(initial);
  const links = useOnboardingLinks();
  const hr = !links.isSelf;
  const [reupload, setReupload] = useState<EmployeeDocument | null>(null);
  const [zoom, setZoom] = useState(100);
  const [rotate, setRotate] = useState(0);
  const e = data.employees.find((x) => x.id === employeeId);
  const picker = useDocumentPicker(viewerName, (doc) => {
    if (!e) return;
    data.saveEmployee(applyDocuments(e, e.documents.map((d) => (d.id === doc.id ? doc : d)), `${doc.name} uploaded`, viewerName));
  });

  const docsHref = links.step(employeeId, "documents");
  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;
  const index = e.documents.findIndex((d) => d.id === documentId);
  const d = e.documents[index];
  if (!d) return <OnboardingNotFound ready={data.ready} what="document" backHref={docsHref} backLabel="Back to Documents" />;

  const prev = e.documents[index - 1];
  const next = e.documents[index + 1];
  const meta = DOCUMENT_STATUS_META[d.status];
  const live = isLiveFile(d.url);
  const isImage = /\.(png|jpe?g)$/i.test(d.fileName ?? "");
  /** The employee can't change a document once HR has verified it. */
  const canReplace = hr || d.status !== "VERIFIED";

  const save = (doc: EmployeeDocument, text: string) =>
    data.saveEmployee(applyDocuments(e, e.documents.map((x) => (x.id === doc.id ? doc : x)), text, viewerName));

  const download = () => {
    if (!live) {
      toast.info("Dummy data — this file isn't stored yet.");
      return;
    }
    const a = document.createElement("a");
    a.href = d.url!;
    a.download = d.fileName ?? d.name;
    a.click();
  };

  const nav = (doc: EmployeeDocument | undefined, label: string, Icon: LucideIcon, iconAfter = false) =>
    doc ? (
      <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
        <Link href={links.document(e.id, doc.id)} title={doc.name} onClick={() => { setZoom(100); setRotate(0); }}>
          {!iconAfter && <Icon className="h-3.5 w-3.5" />}
          {label}
          {iconAfter && <Icon className="h-3.5 w-3.5" />}
        </Link>
      </Button>
    ) : (
      <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" disabled>
        {!iconAfter && <Icon className="h-3.5 w-3.5" />}
        {label}
        {iconAfter && <Icon className="h-3.5 w-3.5" />}
      </Button>
    );

  return (
    <StepShell
      employee={e}
      step="documents"
      title={d.name}
      subtitle={d.uploadedAt ? `Uploaded by ${d.uploadedBy ?? "—"} on ${formatDateTime(d.uploadedAt)}` : "Not uploaded yet"}
      crumbs={[{ label: d.name }]}
      actions={
        <div className="hidden items-center gap-2 sm:flex">
          {nav(prev, "Previous", ChevronLeft)}
          {nav(next, "Next", ChevronRight, true)}
        </div>
      }
      footer={
        <div>
          <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-semibold">
            <Link href={docsHref}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Documents
            </Link>
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* Viewer */}
        <section className="flex min-h-[480px] flex-col overflow-hidden rounded-lg border border-border/70 bg-slate-800 shadow-sm">
          {live && isImage && (
            <div className="flex items-center justify-center gap-1 border-b border-white/10 px-3 py-1.5 text-white/80">
              <ViewerBtn label="Zoom out" icon={ZoomOut} onClick={() => setZoom((z) => Math.max(50, z - 25))} />
              <span className="w-12 text-center text-xs tabular-nums">{zoom}%</span>
              <ViewerBtn label="Zoom in" icon={ZoomIn} onClick={() => setZoom((z) => Math.min(250, z + 25))} />
              <span className="mx-2 h-4 w-px bg-white/20" />
              <ViewerBtn label="Rotate left" icon={RotateCcw} onClick={() => setRotate((r) => r - 90)} />
              <ViewerBtn label="Rotate right" icon={RotateCw} onClick={() => setRotate((r) => r + 90)} />
              <ViewerBtn label="Open full size" icon={Maximize2} onClick={() => window.open(d.url!, "_blank", "noopener,noreferrer")} />
            </div>
          )}
          <div className="flex flex-1 items-center justify-center overflow-auto p-6">
            {live && isImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={d.url!}
                alt={d.name}
                style={{ transform: `rotate(${rotate}deg) scale(${zoom / 100})` }}
                className="max-h-[60vh] max-w-full rounded shadow-lg transition-transform"
              />
            ) : live ? (
              <iframe src={d.url!} title={d.name} className="h-[65vh] w-full rounded bg-white" />
            ) : (
              <div className="flex max-w-xs flex-col items-center gap-3 text-center text-white/80">
                <span className="flex h-16 w-16 items-center justify-center rounded-xl bg-white/10">
                  <FileText className="h-8 w-8" />
                </span>
                {isReceived(d) ? (
                  <>
                    <p className="text-sm font-medium text-white">{d.fileName}</p>
                    <p className="text-xs">Dummy data — the file itself isn&apos;t stored yet. Files you upload in this tab show here.</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-white">Not uploaded yet</p>
                    <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => picker.pick(d)}>
                      <Upload className="h-3.5 w-3.5" />
                      Upload file
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Details + actions */}
        <div className="flex flex-col gap-4">
          <PulseCard title="Document Details" action={<StatusPill tone={meta.tone}>{meta.label}</StatusPill>}>
            <dl className="space-y-2.5 text-sm">
              <Detail label="Type" value={d.category} />
              <Detail label="Required" value={d.required ? "Yes" : "Optional"} />
              <Detail label="File name" value={d.fileName ?? "—"} />
              <Detail label="File size" value={formatFileSize(d.sizeKb)} />
              <Detail label="Uploaded by" value={d.uploadedBy ?? "—"} />
              <Detail label="Uploaded on" value={d.uploadedAt ? formatDateTime(d.uploadedAt) : "—"} />
              {d.verifiedBy && <Detail label="Verified by" value={d.verifiedBy} />}
              <Detail label="Accepted" value={`${d.formats.join(", ")} · max ${d.maxSizeMb} MB`} />
            </dl>
            {d.status === "REUPLOAD" && d.reuploadReason && (
              <p className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">Re-upload asked: {d.reuploadReason}</p>
            )}
          </PulseCard>

          <PulseCard title="Actions">
            <div className="flex flex-col gap-2">
              {hr && d.status === "UPLOADED" && (
                <Button
                  size="sm"
                  className="h-9 gap-1.5 bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700"
                  onClick={() => {
                    save(verifyDocument(d, viewerName), `${d.name} verified`);
                    toast.success(`${d.name} verified.`);
                  }}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Verify document
                </Button>
              )}
              {hr && isReceived(d) && (
                <Button size="sm" variant="outline" className="h-9 gap-1.5 text-xs font-semibold" onClick={() => setReupload(d)}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  Ask for re-upload
                </Button>
              )}
              {canReplace && (
                <Button size="sm" variant="outline" className="h-9 gap-1.5 text-xs font-semibold" onClick={() => picker.pick(d)}>
                  <Upload className="h-3.5 w-3.5" />
                  {isReceived(d) ? "Replace file" : "Upload file"}
                </Button>
              )}
              {isReceived(d) && (
                <Button size="sm" variant="outline" className="h-9 gap-1.5 text-xs font-semibold" onClick={download}>
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              )}
            </div>
            {isReceived(d) && (
              <p className="mt-3 text-[11px] text-muted-foreground">
                {hr
                  ? "Asking for a re-upload marks it as not received and tells the employee why."
                  : d.status === "VERIFIED"
                    ? "HR has verified this document, so it can't be changed. Ask HR if it needs updating."
                    : "HR will check this document. You can replace it until then."}
              </p>
            )}
          </PulseCard>

          <div className="flex gap-2 sm:hidden">
            {nav(prev, "Previous", ChevronLeft)}
            {nav(next, "Next", ChevronRight, true)}
          </div>
        </div>
      </div>

      {picker.input}
      <ReuploadDialog
        doc={reupload}
        onClose={() => setReupload(null)}
        onConfirm={(reason) => {
          if (!reupload) return;
          save(askReupload(reupload, reason), `Re-upload asked for ${reupload.name}`);
          toast.success(`Asked for ${reupload.name} again.`);
          setReupload(null);
        }}
      />
    </StepShell>
  );
}

function ViewerBtn({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex h-7 w-7 items-center justify-center rounded hover:bg-white/10">
      <Icon className="h-4 w-4" />
    </button>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 truncate text-right font-medium text-foreground")} title={value}>
        {value}
      </dd>
    </div>
  );
}
