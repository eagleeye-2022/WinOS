"use client";

// The offer letter: a TipTap editor (our app-wide rich-text stack) with a small letter toolbar, and a
// paper-style preview that can be printed / saved as PDF.

import { useEffect } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { TextAlign } from "@tiptap/extension-text-align";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Printer,
  Redo2,
  Underline as UnderlineIcon,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { COMPANY_NAME } from "../onboarding";

/** Letter typography (no prose plugin in this app). */
export const LETTER_CLASS = cn(
  "text-sm leading-relaxed text-foreground",
  "[&_p]:my-3 [&_p:first-child]:mt-0",
  "[&_h2]:my-5 [&_h2]:text-base [&_h2]:font-bold [&_h2]:uppercase [&_h2]:tracking-[0.2em]",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6",
  "[&_strong]:font-semibold"
);

export function OfferLetterEditor({ value, onChange }: { value: string; onChange: (html: string) => void }) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [StarterKit.configure({ link: false, code: false, codeBlock: false, blockquote: false }), TextAlign.configure({ types: ["heading", "paragraph"] })],
    content: value,
    editorProps: {
      attributes: { class: cn(LETTER_CLASS, "min-h-[420px] px-6 py-5 focus:outline-none sm:px-10"), "aria-label": "Offer letter" },
    },
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  });

  // Replaced from outside (e.g. "Update letter from terms").
  useEffect(() => {
    if (editor && value !== editor.getHTML()) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-card">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor | null }) {
  const btn = (icon: LucideIcon, label: string, run: () => void, active = false, disabled = false) => {
    const Icon = icon;
    return (
      <button
        key={label}
        type="button"
        title={label}
        aria-label={label}
        aria-pressed={active}
        disabled={!editor || disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={run}
        className={cn(
          "flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40",
          active && "bg-primary/10 text-primary"
        )}
      >
        <Icon className="h-4 w-4" />
      </button>
    );
  };
  const chain = () => editor!.chain().focus();
  const sep = (k: string) => <span key={k} className="mx-1 h-5 w-px bg-border" />;
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b bg-muted/30 px-2 py-1.5">
      {btn(Undo2, "Undo", () => chain().undo().run(), false, !editor?.can().undo())}
      {btn(Redo2, "Redo", () => chain().redo().run(), false, !editor?.can().redo())}
      {sep("s1")}
      {btn(Heading2, "Heading", () => chain().toggleHeading({ level: 2 }).run(), editor?.isActive("heading", { level: 2 }))}
      {btn(Bold, "Bold", () => chain().toggleBold().run(), editor?.isActive("bold"))}
      {btn(Italic, "Italic", () => chain().toggleItalic().run(), editor?.isActive("italic"))}
      {btn(UnderlineIcon, "Underline", () => chain().toggleUnderline().run(), editor?.isActive("underline"))}
      {sep("s2")}
      {btn(AlignLeft, "Align left", () => chain().setTextAlign("left").run(), editor?.isActive({ textAlign: "left" }))}
      {btn(AlignCenter, "Align center", () => chain().setTextAlign("center").run(), editor?.isActive({ textAlign: "center" }))}
      {btn(AlignRight, "Align right", () => chain().setTextAlign("right").run(), editor?.isActive({ textAlign: "right" }))}
      {sep("s3")}
      {btn(List, "Bulleted list", () => chain().toggleBulletList().run(), editor?.isActive("bulletList"))}
      {btn(ListOrdered, "Numbered list", () => chain().toggleOrderedList().run(), editor?.isActive("orderedList"))}
    </div>
  );
}

/** The letter on a white "page" with the company letterhead. */
export function LetterPaper({ html, className }: { html: string; className?: string }) {
  return (
    <div className={cn("mx-auto w-full max-w-[720px] rounded-md border border-border/70 bg-white px-8 py-8 text-slate-900 shadow-sm sm:px-12", className)}>
      <div className="mb-6 flex items-center justify-between border-b border-slate-200 pb-4">
        <span className="text-base font-bold tracking-tight">{COMPANY_NAME}</span>
        <span className="text-[11px] text-slate-500">eagleeyedigital.io</span>
      </div>
      <div className={cn(LETTER_CLASS, "text-slate-900")} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

export function printLetter(html: string, title: string) {
  const w = window.open("", "_blank", "width=820,height=1000");
  if (!w) return;
  w.document.write(`<!doctype html><html><head><title>${title.replace(/</g, "")}</title>
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;margin:48px 64px;font-size:14px;line-height:1.65}
  header{display:flex;justify-content:space-between;border-bottom:1px solid #e2e8f0;padding-bottom:12px;margin-bottom:24px}
  header b{font-size:16px} header span{font-size:11px;color:#64748b}
  h2{text-transform:uppercase;letter-spacing:.2em;font-size:15px} p{margin:12px 0}
</style></head><body><header><b>${COMPANY_NAME}</b><span>eagleeyedigital.io</span></header>${html}</body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

export function OfferLetterPreview({ html, candidateName, open, onClose }: { html: string; candidateName: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[820px]">
        <DialogHeader>
          <DialogTitle>Offer letter preview</DialogTitle>
          <DialogDescription>How {candidateName} will see it.</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg bg-slate-100 p-4 dark:bg-muted/40">
          <LetterPaper html={html} />
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={() => printLetter(html, `Offer Letter - ${candidateName}`)} className="h-9 gap-1.5 text-xs font-semibold">
            <Printer className="h-3.5 w-3.5" />
            Print / Save as PDF
          </Button>
          <Button type="button" onClick={onClose} className="h-9 px-5 text-xs font-semibold">
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
