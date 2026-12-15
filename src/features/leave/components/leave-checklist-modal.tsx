"use client";

import { useEffect, useState } from "react";
import { Mail, MessageCircle, PhoneCall, ListChecks } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

/** Step 3 is answered one of two ways: the manager was called, or they already replied. */
type CallStep = "" | "CALLED" | "REPLIED";

interface LeaveChecklistModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once every step is done; the form then submits the leave. */
  onConfirm: () => void;
}

/**
 * The to-dos before applying for leave: mail the manager, message them on Cliq / WhatsApp, and
 * call them if neither got a reply. "Continue & Apply" stays disabled until all three are done.
 * UI only — nothing here is saved.
 */
export function LeaveChecklistModal({ open, onOpenChange, onConfirm }: LeaveChecklistModalProps) {
  const [mailed, setMailed] = useState(false);
  const [messaged, setMessaged] = useState(false);
  const [callStep, setCallStep] = useState<CallStep>("");

  // Each time it opens, start with nothing ticked.
  useEffect(() => {
    if (open) {
      setMailed(false);
      setMessaged(false);
      setCallStep("");
    }
  }, [open]);

  const allDone = mailed && messaged && callStep !== "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-5">
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ListChecks className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            Before you apply
          </DialogTitle>
          <DialogDescription className="text-xs">
            Let your manager know about your leave. Tick each step once it&apos;s done.
          </DialogDescription>
        </DialogHeader>

        <ol className="space-y-3">
          <ChecklistStep
            n={1}
            icon={<Mail className="h-4 w-4" />}
            title="Write a mail to your manager"
            hint="Share the leave dates and the reason."
            done={mailed}
          >
            <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
              <Checkbox checked={mailed} onCheckedChange={(v) => setMailed(v === true)} />
              I&apos;ve sent the mail
            </label>
          </ChecklistStep>

          <ChecklistStep
            n={2}
            icon={<MessageCircle className="h-4 w-4" />}
            title="Message your manager on Cliq or WhatsApp"
            hint="A short note that you've mailed about your leave."
            done={messaged}
          >
            <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
              <Checkbox checked={messaged} onCheckedChange={(v) => setMessaged(v === true)} />
              I&apos;ve sent the message
            </label>
          </ChecklistStep>

          <ChecklistStep
            n={3}
            icon={<PhoneCall className="h-4 w-4" />}
            title="No reply? Call your manager"
            hint="If the mail and message aren't seen or answered, give them a call."
            done={callStep !== ""}
          >
            <div className="flex flex-col gap-1.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                <Checkbox
                  checked={callStep === "CALLED"}
                  onCheckedChange={(v) => setCallStep(v === true ? "CALLED" : "")}
                />
                I&apos;ve called my manager
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                <Checkbox
                  checked={callStep === "REPLIED"}
                  onCheckedChange={(v) => setCallStep(v === true ? "REPLIED" : "")}
                />
                My manager already replied, no call needed
              </label>
            </div>
          </ChecklistStep>
        </ol>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-9 rounded-md px-5 text-xs font-semibold"
          >
            Back
          </Button>
          <Button
            type="button"
            disabled={!allDone}
            onClick={onConfirm}
            className="h-9 rounded-md bg-blue-600 px-6 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Continue &amp; Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChecklistStep({
  n,
  icon,
  title,
  hint,
  done,
  children,
}: {
  n: number;
  icon: React.ReactNode;
  title: string;
  hint: string;
  done: boolean;
  children: React.ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex gap-3 rounded-md border p-3 transition-colors",
        done
          ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/50 dark:bg-emerald-950/20"
          : "border-border/70 bg-background"
      )}
    >
      <span
        className={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold",
          done
            ? "bg-emerald-600 text-white"
            : "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
        )}
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <span className="text-muted-foreground">{icon}</span>
            {title}
          </p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        {children}
      </div>
    </li>
  );
}
