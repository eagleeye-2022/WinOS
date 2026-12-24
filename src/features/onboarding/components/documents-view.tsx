"use client";

// Employee onboarding → step 3, Documents. HR uploads on the employee's behalf, verifies what came in,
// asks for re-uploads, and can add one-off requirements. The step completes once every required
// document is in (verifying can happen after).

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Eye, FilePlus2, FileText, Image as ImageIcon, Lock, MoreVertical, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PulseCard, StatusPill } from "@/components/pulse/pulse-ui";
import { toast } from "@/components/shared/toast";
import { applyDocuments, askReupload, DOCUMENT_STATUS_META, documentsSummary, formatDateKey, formatFileSize, isReceived, setStep, verifyDocument } from "../onboarding";
import type { EmployeeDocument, OnboardingEmployee, OnboardingSnapshot } from "../types";
import { useOnboarding } from "../data/mock-store";
import { OnboardingNotFound } from "./onboarding-shared";
import { nextStepTarget, ProgressRing, StepFooter, StepShell } from "./step-shell";
import { useOnboardingLinks } from "./onboarding-mode";
import { AddDocumentDialog, ReuploadDialog, useDocumentPicker } from "./document-dialogs";

export function DocumentsView({ initial, employeeId, viewerName }: { initial: OnboardingSnapshot; employeeId: string; viewerName: string }) {
  const router = useRouter();
  const links = useOnboardingLinks();
  const hr = !links.isSelf;
  const data = useOnboarding(initial);
  const [adding, setAdding] = useState(false);
  const [reupload, setReupload] = useState<EmployeeDocument | null>(null);
  const e = data.employees.find((x) => x.id === employeeId);

  /** Replaces one document (or adds / removes) and logs it; any change marks the step in progress. */
  const update = (emp: OnboardingEmployee, docs: EmployeeDocument[], text: string) => {
    data.saveEmployee(applyDocuments(emp, docs, text, viewerName));
  };
  const replace = (emp: OnboardingEmployee, doc: EmployeeDocument, text: string) =>
    update(
      emp,
      emp.documents.map((d) => (d.id === doc.id ? doc : d)),
      text
    );

  const picker = useDocumentPicker(viewerName, (doc) => e && replace(e, doc, `${doc.name} uploaded`));

  if (!e) return <OnboardingNotFound ready={data.ready} what="employee" backHref={links.notFound.href} backLabel={links.notFound.label} />;

  const summary = documentsSummary(e.documents);
  const percent = summary.required ? Math.round((summary.requiredReceived / summary.required) * 100) : 100;
  const next = nextStepTarget(links, e.id, "documents");

  const complete = () => {
    if (!summary.allRequiredIn) return;
    data.saveEmployee(setStep(e, "documents", "COMPLETED", viewerName, new Date().toISOString()));
    toast.success("Documents step completed.");
    router.push(next.href);
  };

  return (
    <StepShell
      employee={e}
      step="documents"
      subtitle={
        hr
          ? "Collect and check the employee's documents. Upload on their behalf if they send them by email."
          : "Upload your documents. HR checks each one and may ask you to upload one again."
      }
      footer={
        <StepFooter
          backHref={links.step(e.id, "personal")}
          backLabel="Personal Information"
          primaryLabel={next.label}
          onPrimary={complete}
          primaryDisabled={!summary.allRequiredIn}
          hint={
            summary.allRequiredIn
              ? summary.toVerify > 0
                ? hr
                  ? `${summary.toVerify} still to verify — you can verify later.`
                  : `HR still has to check ${summary.toVerify}.`
                : undefined
              : `${summary.missing.length} required document${summary.missing.length === 1 ? "" : "s"} missing`
          }
        />
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        <PulseCard
          title="Documents"
          subtitle={`${summary.received} of ${summary.total} received · ${summary.verified} verified`}
          icon={<FileText className="h-4 w-4" />}
          action={
            hr ? (
              <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => setAdding(true)}>
                <FilePlus2 className="h-3.5 w-3.5" />
                Add Document
              </Button>
            ) : undefined
          }
          bodyClassName="px-0 pb-0 pt-3"
          className="min-w-0"
        >
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-10 pl-5">Document</TableHead>
                <TableHead className="h-10">Status</TableHead>
                <TableHead className="h-10">File</TableHead>
                <TableHead className="h-10 pr-5 text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {e.documents.map((d) => {
                const meta = DOCUMENT_STATUS_META[d.status];
                const received = isReceived(d);
                const viewHref = links.document(e.id, d.id);
                const Icon = d.category === "Photo" ? ImageIcon : FileText;
                return (
                  <TableRow key={d.id} className="align-top">
                    <TableCell className="py-3 pl-5">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
                            {d.name}
                            {!d.required && <span className="text-[10px] font-normal text-muted-foreground">(optional)</span>}
                            {d.custom && <StatusPill tone="violet" className="px-1.5 py-0 text-[10px]">Added</StatusPill>}
                          </p>
                          <p className="text-xs text-muted-foreground">{d.description || d.category}</p>
                          {d.status === "REUPLOAD" && d.reuploadReason && (
                            <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">Asked again: {d.reuploadReason}</p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                    </TableCell>
                    <TableCell className="py-3">
                      {received && d.fileName ? (
                        <Link href={viewHref} className="block max-w-[200px] hover:underline">
                          <span className="block truncate text-xs font-medium text-foreground">{d.fileName}</span>
                          <span className="block text-[11px] text-muted-foreground">
                            {formatDateKey(d.uploadedAt?.slice(0, 10))} · {formatFileSize(d.sizeKb)}
                          </span>
                        </Link>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          {d.formats.join(", ")} · max {d.maxSizeMb} MB
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="py-3 pr-5">
                      <div className="flex items-center justify-end gap-1">
                        {received ? (
                          <>
                            {hr && d.status === "UPLOADED" && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 px-2 text-xs"
                                onClick={() => {
                                  replace(e, verifyDocument(d, viewerName), `${d.name} verified`);
                                  toast.success(`${d.name} verified.`);
                                }}
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Verify
                              </Button>
                            )}
                            <Button asChild size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label={`View ${d.name}`}>
                              <Link href={viewHref}>
                                <Eye className="h-4 w-4" />
                              </Link>
                            </Button>
                          </>
                        ) : (
                          <Button size="sm" className="h-7 gap-1 px-2.5 text-xs" onClick={() => picker.pick(d)}>
                            <Upload className="h-3.5 w-3.5" />
                            Upload
                          </Button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label={`More for ${d.name}`}>
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            {received && (
                              <>
                                <DropdownMenuItem className="text-xs" onSelect={() => picker.pick(d)}>
                                  <Upload className="mr-2 h-3.5 w-3.5" />
                                  Replace file
                                </DropdownMenuItem>
                                {hr && (
                                  <DropdownMenuItem className="text-xs" onSelect={() => setReupload(d)}>
                                    <RotateCcw className="mr-2 h-3.5 w-3.5" />
                                    Ask for re-upload
                                  </DropdownMenuItem>
                                )}
                              </>
                            )}
                            {!received && (
                              <DropdownMenuItem className="text-xs" onSelect={() => picker.pick(d)}>
                                <Upload className="mr-2 h-3.5 w-3.5" />
                                Upload file
                              </DropdownMenuItem>
                            )}
                            {hr && d.custom && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-xs text-rose-600 focus:text-rose-700 dark:text-rose-400"
                                  onSelect={() => {
                                    update(
                                      e,
                                      e.documents.filter((x) => x.id !== d.id),
                                      `${d.name} removed from the list`
                                    );
                                    toast.success(`${d.name} removed.`);
                                  }}
                                >
                                  <Trash2 className="mr-2 h-3.5 w-3.5" />
                                  Remove from list
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="flex items-center gap-1.5 border-t px-5 py-2.5 text-[11px] text-muted-foreground">
            <Lock className="h-3 w-3" />
            Documents are visible to HR and the employee only.
          </p>
        </PulseCard>

        <div className="flex flex-col gap-4">
          <PulseCard title="Required Documents">
            <div className="flex items-center gap-4">
              <ProgressRing percent={percent} />
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {summary.requiredReceived} of {summary.required} received
                </p>
                <p className="text-xs text-muted-foreground">
                  {summary.allRequiredIn ? "All required documents are in." : `Missing: ${summary.missing.map((d) => d.name).join(", ")}`}
                </p>
              </div>
            </div>
          </PulseCard>

          <PulseCard title="Guidelines">
            <ul className="space-y-2 text-xs text-muted-foreground">
              {[
                "Clear, readable scans or photos",
                "PDF, JPG or PNG unless the row says otherwise",
                "Up to 5 MB per file (shown on each row)",
                "Valid, unexpired documents",
                "Self-attested copies where applicable",
              ].map((g) => (
                <li key={g} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  {g}
                </li>
              ))}
            </ul>
          </PulseCard>
        </div>
      </div>

      {picker.input}
      <AddDocumentDialog open={adding} existingNames={e.documents.map((d) => d.name)} onClose={() => setAdding(false)} onAdd={(doc) => update(e, [...e.documents, doc], `${doc.name} requested`)} />
      <ReuploadDialog
        doc={reupload}
        onClose={() => setReupload(null)}
        onConfirm={(reason) => {
          if (!reupload) return;
          replace(e, askReupload(reupload, reason), `Re-upload asked for ${reupload.name}`);
          toast.success(`Asked for ${reupload.name} again.`);
          setReupload(null);
        }}
      />
    </StepShell>
  );
}
