"use client";

// A payroll day opened from the calendar / team grid: the same attendance drawer and actions as
// My Attendance (regularize, apply leave, comp-off, edit times, mark absent), or — for a manager
// looking at a member — edit times / mark absent / regularize on their behalf. Everything goes through
// the attendance actions, which check their own permissions; afterwards the page is refreshed so the
// payroll figures recalculate.

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionRequiredItem, AttendanceRecord } from "@/features/attendance/types";
import { AttendanceDetailsDrawer, type EditAttendanceTimes } from "@/features/attendance/components/attendance-details-drawer";
import { RegularizeAttendanceModal } from "@/features/attendance/components/regularize-attendance-modal";
import { ApplyLeaveModal } from "@/features/attendance/components/apply-leave-modal";
import { CompensatoryRequestModal } from "@/features/attendance/components/compensatory-request-modal";
import { editAttendanceTimesAction, markAttendanceAbsentAction } from "@/features/attendance/actions/attendance-actions";
import { normaliseSandwichAction } from "@/features/attendance/actions/sandwich-actions";
import { usePageViewState } from "@/lib/navigation/use-url-state";

type SelfAction = { kind: "regularize" | "leave" | "compoff"; date: string } | null;

interface PayrollDayActionsProps {
  mode: "my" | "member";
  userId: string;
  /** The month's attendance records by date; null when the viewer can't open attendance. */
  records: Record<string, AttendanceRecord> | null;
  openKey: string | null;
  onClose: () => void;
  /** attendance.edit reaches this person: Edit times / Mark as absent. */
  canEditAttendance: boolean;
  /** Member mode: open the Regularize on Behalf form for a date (null → not allowed). */
  onRegularizeOnBehalf?: ((date: string) => void) | null;
}

function actionItem(record: AttendanceRecord, issue: string): ActionRequiredItem {
  return { id: `act-${record.date}`, date: record.date, formattedDate: record.formattedDate, dayName: record.dayOfWeek, issue };
}

export function PayrollDayActions({
  mode,
  userId,
  records,
  openKey,
  onClose,
  canEditAttendance,
  onRegularizeOnBehalf,
}: PayrollDayActionsProps) {
  const router = useRouter();
  const [selfAction, setSelfAction] = usePageViewState<SelfAction>("payroll:self-action", null);
  const record = openKey && records ? records[openKey] ?? null : null;
  const actionRecord = selfAction && records ? records[selfAction.date] ?? null : null;

  const refresh = () => router.refresh();

  const editTimes = async (r: AttendanceRecord, values: EditAttendanceTimes): Promise<string | null> => {
    try {
      const res = await editAttendanceTimesAction({ userId, date: r.date, ...values });
      if (!res.success) return res.message;
      toast.success("Attendance times updated — payroll recalculated");
      refresh();
      return null;
    } catch (err) {
      console.error("[payroll] edit times failed:", err);
      return "Couldn't save the times — please try again.";
    }
  };

  const markAbsent = async (r: AttendanceRecord, note: string): Promise<string | null> => {
    try {
      const res = await markAttendanceAbsentAction({ userId, date: r.date, note });
      if (!res.success) return res.message;
      toast.success("Marked absent — payroll recalculated");
      refresh();
      return null;
    } catch (err) {
      console.error("[payroll] mark absent failed:", err);
      return "Couldn't mark the day absent — please try again.";
    }
  };

  const normaliseSandwich = async (r: AttendanceRecord, normalise: boolean, note: string): Promise<string | null> => {
    try {
      const res = await normaliseSandwichAction({ userId, date: r.date, normalise, note });
      if (!res.success) return res.message;
      toast.success(`${normalise ? "Sandwich days normalised" : "Sandwich days charged again"} — payroll recalculated`);
      refresh();
      return null;
    } catch (err) {
      console.error("[payroll] normalise sandwich failed:", err);
      return "Couldn't save — please try again.";
    }
  };

  const openSelf = (kind: NonNullable<SelfAction>["kind"]) => (r: AttendanceRecord) => {
    onClose();
    setSelfAction({ kind, date: r.date });
  };

  const regularizeIssue = (r: AttendanceRecord) =>
    r.actionRequiredReason || (r.checkInTime && !r.checkOutTime ? "Missing Check-out" : "Missing Check-in & Check-out");

  const done = () => {
    setSelfAction(null);
    refresh();
  };

  return (
    <>
      <AttendanceDetailsDrawer
        record={record}
        isOpen={Boolean(record)}
        onClose={onClose}
        onRegularize={
          mode === "my"
            ? openSelf("regularize")
            : onRegularizeOnBehalf
            ? (r) => {
                onClose();
                onRegularizeOnBehalf(r.date);
              }
            : undefined
        }
        onApplyLeave={mode === "my" ? openSelf("leave") : undefined}
        onRequestCompOff={mode === "my" ? openSelf("compoff") : undefined}
        onEditTimes={canEditAttendance ? editTimes : undefined}
        onMarkAbsent={canEditAttendance ? markAbsent : undefined}
        // Never on one's own payroll: another manager has to normalise it.
        onNormaliseSandwich={mode === "member" && canEditAttendance ? normaliseSandwich : undefined}
        historyUserId={userId}
        // The day's report: their own (editable) on My Payroll, the member's (read-only) on Team Payroll.
        report={mode === "my" ? {} : { userId }}
      />

      {mode === "my" && (
        <>
          <RegularizeAttendanceModal
            isOpen={selfAction?.kind === "regularize" && Boolean(actionRecord)}
            onClose={() => setSelfAction(null)}
            target={
              actionRecord
                ? {
                    dateKey: actionRecord.date,
                    label: `${actionRecord.formattedDate} (${actionRecord.dayOfWeek})`,
                    issue: regularizeIssue(actionRecord),
                    existingCheckIn: actionRecord.checkInTime,
                  }
                : null
            }
            onSubmitSuccess={done}
          />
          <ApplyLeaveModal
            isOpen={selfAction?.kind === "leave" && Boolean(actionRecord)}
            onClose={() => setSelfAction(null)}
            item={actionRecord ? actionItem(actionRecord, "Apply leave for missing date") : null}
            onSubmitSuccess={done}
          />
          <CompensatoryRequestModal
            isOpen={selfAction?.kind === "compoff" && Boolean(actionRecord)}
            onClose={() => setSelfAction(null)}
            record={actionRecord}
            onSubmitSuccess={done}
          />
        </>
      )}
    </>
  );
}
