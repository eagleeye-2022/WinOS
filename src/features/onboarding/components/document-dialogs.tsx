"use client";

// Document pop-ups shared by the Documents step and the document viewer: add a requirement, ask for a
// re-upload, and the hidden file picker used for uploads (HR uploads on the employee's behalf).

import { useEffect, useRef, useState } from "react";
import { FilePlus2, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/shared/toast";
import { checkDocumentFile, DOCUMENT_CATEGORIES, DOCUMENT_FORMATS, DOCUMENT_SIZE_OPTIONS, newDocument, uploadDocument } from "../onboarding";
import type { DocumentCategory, DocumentFormat, EmployeeDocument } from "../types";
import { rememberFile } from "../data/mock-store";

const fieldLabel = "text-xs font-semibold text-foreground";
const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";
const ACCEPT: Record<DocumentFormat, string> = { PDF: ".pdf", JPG: ".jpg,.jpeg", PNG: ".png" };

/**
 * One hidden file input for a page: `pick(doc)` opens it for that document; a valid file is turned
 * into the uploaded document and handed to `onUploaded`.
 */
export function useDocumentPicker(uploadedBy: string, onUploaded: (doc: EmployeeDocument) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<EmployeeDocument | null>(null);

  const pick = (doc: EmployeeDocument) => {
    setTarget(doc);
    // Next frame, so the input's `accept` matches this document.
    requestAnimationFrame(() => ref.current?.click());
  };

  const input = (
    <input
      ref={ref}
      type="file"
      className="hidden"
      accept={target ? target.formats.map((f) => ACCEPT[f]).join(",") : undefined}
      onChange={(ev) => {
        const file = ev.target.files?.[0];
        ev.target.value = "";
        if (!file || !target) return;
        const problem = checkDocumentFile(target, file);
        if (problem) {
          toast.error(`${target.name}: ${problem}`);
          return;
        }
        onUploaded(uploadDocument(target, { fileName: file.name, sizeKb: Math.max(1, Math.round(file.size / 1024)), url: rememberFile(file), by: uploadedBy, at: new Date().toISOString() }));
        toast.success(`${target.name} uploaded.`);
      }}
    />
  );

  return { pick, input };
}

export function AddDocumentDialog({
  open,
  existingNames,
  onClose,
  onAdd,
}: {
  open: boolean;
  existingNames: string[];
  onClose: () => void;
  onAdd: (doc: EmployeeDocument) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<DocumentCategory>("Other");
  const [required, setRequired] = useState(true);
  const [formats, setFormats] = useState<DocumentFormat[]>([...DOCUMENT_FORMATS]);
  const [maxSize, setMaxSize] = useState(5);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setDescription("");
    setCategory("Other");
    setRequired(true);
    setFormats([...DOCUMENT_FORMATS]);
    setMaxSize(5);
    setError(null);
  }, [open]);

  const toggleFormat = (f: DocumentFormat) => setFormats((all) => (all.includes(f) ? all.filter((x) => x !== f) : [...all, f]));

  const submit = () => {
    const n = name.trim();
    if (n.length < 2) return setError("Enter the document name.");
    if (existingNames.some((x) => x.toLowerCase() === n.toLowerCase())) return setError("This document is already on the list.");
    if (formats.length === 0) return setError("Allow at least one file format.");
    onAdd(newDocument(`doc-${Date.now().toString(36)}`, { name: n, description: description.trim(), category, required, formats, maxSizeMb: maxSize, custom: true }));
    toast.success(`${n} added to the list.`);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Add document</DialogTitle>
          <DialogDescription>Ask this employee for one more document.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="ad-name" className={fieldLabel}>
              Document name <span className="text-rose-500">*</span>
            </label>
            <input id="ad-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Driving Licence, Relieving Letter" className={inputCls} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ad-desc" className={fieldLabel}>
              Instructions <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea id="ad-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value.slice(0, 200))} placeholder="What exactly to upload" className="resize-none text-sm" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className={fieldLabel}>Type</span>
              <Select value={category} onValueChange={(v) => setCategory(v as DocumentCategory)}>
                <SelectTrigger aria-label="Type" className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOCUMENT_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c} className="text-sm">
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>Max file size</span>
              <Select value={String(maxSize)} onValueChange={(v) => setMaxSize(Number(v))}>
                <SelectTrigger aria-label="Max file size" className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOCUMENT_SIZE_OPTIONS.map((s) => (
                    <SelectItem key={s} value={String(s)} className="text-sm">
                      {s} MB
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <span className={fieldLabel}>Accepted formats</span>
            <div className="flex gap-2">
              {DOCUMENT_FORMATS.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={formats.includes(f)}
                  onClick={() => toggleFormat(f)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                    formats.includes(f) ? "border-primary bg-primary/10 text-primary" : "border-input text-muted-foreground hover:text-foreground"
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Required">
            {[
              { v: true, label: "Required", sub: "Needed to finish this step" },
              { v: false, label: "Optional", sub: "Can be skipped" },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                role="radio"
                aria-checked={required === o.v}
                onClick={() => setRequired(o.v)}
                className={cn(
                  "rounded-md border px-3 py-2 text-left transition-colors",
                  required === o.v ? "border-primary bg-primary/5" : "border-input hover:bg-muted/40"
                )}
              >
                <span className="block text-sm font-semibold text-foreground">{o.label}</span>
                <span className="block text-[11px] text-muted-foreground">{o.sub}</span>
              </button>
            ))}
          </div>
          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" onClick={submit} className="h-9 gap-1.5 px-5 text-xs font-semibold">
            <FilePlus2 className="h-3.5 w-3.5" />
            Add document
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const REUPLOAD_REASONS = ["Blurry or unreadable", "Wrong document", "Expired document", "Pages missing", "Name doesn't match"];

export function ReuploadDialog({ doc, onClose, onConfirm }: { doc: EmployeeDocument | null; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (doc) setReason("");
  }, [doc]);
  return (
    <Dialog open={doc !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Ask for a re-upload?</DialogTitle>
          <DialogDescription>{doc?.name} goes back to the employee to upload again. Tell them what&apos;s wrong.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {REUPLOAD_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                  reason === r ? "border-primary bg-primary/10 text-primary" : "border-input text-muted-foreground hover:text-foreground"
                )}
              >
                {r}
              </button>
            ))}
          </div>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} placeholder="Reason (the employee sees this)" className="resize-none text-sm" />
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} className="h-9 text-xs font-semibold">
            Cancel
          </Button>
          <Button type="button" disabled={reason.trim().length < 3} onClick={() => onConfirm(reason)} className="h-9 gap-1.5 bg-rose-600 px-5 text-xs font-semibold text-white hover:bg-rose-700">
            <RotateCcw className="h-3.5 w-3.5" />
            Ask for re-upload
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
