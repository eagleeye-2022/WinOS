"use client";

import { UserAvatar } from "@/components/shared/user-avatar";
import { UserName } from "@/components/shared/user-card";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X, Pencil, Trash2, Clock, Crown, User as UserIcon, Loader2, Repeat, MapPin, Link as LinkIcon } from "lucide-react";
import { deleteCalendarEvent, type DeleteEventState } from "../actions/delete-event";
import { respondToCalendarInvite } from "../actions/respond-to-invite";
import { CALENDAR_TIMEZONE, formatFullDate, isSameDay, istParts, safeMeetingUrl } from "../utils";
import { describeRule } from "../recurrence";
import type { CalendarEventView } from "../queries";

type Props = {
  event: CalendarEventView;
  currentUserEmail: string;
  onClose: () => void;
  onEdit: () => void;
  onRespond?: (status: string) => void;
};

type InviteResponse = "accept" | "tentative" | "decline";

const RESPONSES: { response: InviteResponse; status: string; label: string; activeClass: string }[] = [
  { response: "accept", status: "ACCEPTED", label: "Accept", activeClass: "border-success/30 bg-success/10 text-success" },
  { response: "tentative", status: "TENTATIVE", label: "Maybe", activeClass: "border-warning/30 bg-warning/10 text-warning" },
  { response: "decline", status: "DECLINED", label: "Decline", activeClass: "border-destructive/30 bg-destructive/10 text-destructive" },
];

const STATUS_ALIASES: Record<string, string> = { ACCEPT: "ACCEPTED", DECLINE: "DECLINED", MAYBE: "TENTATIVE" };

export function EventDetailPopover({ event, currentUserEmail, onClose, onEdit, onRespond }: Props) {
  const router = useRouter();
  const [localStatus, setLocalStatus] = useState<string | null>(null);

  const [deleteState, deleteAction, deletePending] = useActionState<DeleteEventState, FormData>(
    deleteCalendarEvent,
    {},
  );
  const [respondPending, startRespond] = useTransition();
  const [pendingResponse, setPendingResponse] = useState<InviteResponse | null>(null);
  const [respondError, setRespondError] = useState<string | null>(null);

  const isFromZoho = event.source === "zoho";
  // A Zoho event without an organizer isn't necessarily the user's own.
  const isOrganizer = event.organizerEmail
    ? event.organizerEmail.toLowerCase() === currentUserEmail.toLowerCase()
    : !isFromZoho;

  // Close only once the server has deleted it; a refusal or failure stays on screen instead.
  const isDeleted = deleteState.message === "deleted";
  useEffect(() => {
    if (!isDeleted) return;
    router.refresh();
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDeleted]);
  if (isDeleted) return null;

  // Older views carry the location inside the description ("Location: …").
  const isLocationText = event.description?.startsWith("Location: ") ?? false;
  const location = event.location || (isLocationText ? event.description.replace("Location: ", "") : "");
  const description = isLocationText ? "" : event.description;
  const meetingUrl = safeMeetingUrl(event.meetingLink);

  // Format Date Badge (e.g. Month: "AUGUST", Day: "17")
  const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: CALENDAR_TIMEZONE })
    .format(event.start)
    .toUpperCase();
  const dayNum = istParts(event.start).day;

  // Format Time Range (e.g. "Today (04:30 PM to 05:30 PM)")
  const timeFormat = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: CALENDAR_TIMEZONE,
  });
  const startTimeStr = timeFormat.format(event.start);
  const endTimeStr = timeFormat.format(event.end);
  const isToday = isSameDay(new Date(), event.start);
  const datePrefix = isToday ? "Today" : formatFullDate(event.start);

  // Attendees Stats Calculation
  const attendees = event.attendees || [];
  const acceptedCount = attendees.filter((a) => a.status === "ACCEPTED").length;
  const declinedCount = attendees.filter((a) => a.status === "DECLINED").length;
  const tentativeCount = attendees.filter((a) => a.status === "TENTATIVE" || a.status === "MAYBE").length;
  const pendingCount = attendees.filter((a) => !a.status || a.status === "NEEDS_ACTION" || a.status === "PENDING").length;

  const currentUserAttendee = event.attendees?.find((a) => {
    if (!a) return false;
    if (currentUserEmail && a.email && a.email.toLowerCase() === currentUserEmail.toLowerCase()) {
      return true;
    }
    return false;
  });

  const rawStatus = (localStatus || currentUserAttendee?.status)?.toUpperCase() || "NEEDS_ACTION";
  const currentUserStatus = STATUS_ALIASES[rawStatus] ?? rawStatus;
  const canRespond = !isOrganizer && !isFromZoho && Boolean(currentUserAttendee);

  function respond(response: InviteResponse, status: string) {
    setPendingResponse(response);
    setRespondError(null);
    startRespond(async () => {
      const formData = new FormData();
      formData.set("eventId", event.id);
      formData.set("response", response);
      const result = await respondToCalendarInvite({}, formData);
      // The new answer is shown only once it's saved.
      if (result.message === "responded") {
        setLocalStatus(status);
        onRespond?.(status);
        router.refresh();
      } else {
        setRespondError(result.message ?? "Could not save your answer. Please try again.");
      }
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-overlay backdrop-blur-xs animate-in fade-in duration-200">
      {/* Slide-over Event Details Drawer Panel styled with WinOS Theme Tokens */}
      <div className="w-full max-w-xl h-full border-l border-border bg-card text-card-foreground shadow-2xl flex flex-col overflow-hidden">
        
        {/* Top Header */}
        <div className="flex items-center justify-between border-b border-border px-6 py-4 bg-background">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>All Events</span>
            <span>&gt;</span>
            <span className="font-semibold text-foreground">Event Details</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          
          {/* Main Event Card Box */}
          <div className="rounded-xl border border-border bg-background/50 p-5 shadow-xs space-y-4">
            
            {/* Top row: Date Badge + Title + Profile Badge */}
            <div className="flex items-start gap-4">
              
              {/* Date Box with Accent Bar */}
              <div className="relative flex flex-col items-center justify-center rounded-lg bg-card border border-border px-4 py-2.5 min-w-[64px] overflow-hidden shadow-2xs">
                <div className="absolute left-0 top-0 bottom-0 w-1 bg-rose-500" />
                <span className="text-xs font-bold text-muted-foreground tracking-wider uppercase">
                  {monthName}
                </span>
                <span className="text-xl font-extrabold text-foreground leading-tight">
                  {dayNum}
                </span>
              </div>

              {/* Title & Host Profile Badge */}
              <div className="flex-1 min-w-0 space-y-1.5">
                <h3 className="text-lg font-bold text-foreground truncate leading-snug">
                  {event.title}
                </h3>
              </div>
            </div>

            {/* Event Time & Timezone */}
            <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
              <Clock size={15} className="text-muted-foreground shrink-0" />
              <span>
                {datePrefix} ({event.isAllDay ? "All day" : `${startTimeStr} to ${endTimeStr}`})
              </span>
              <span className="text-muted-foreground font-semibold">Asia/Calcutta</span>
            </div>

            {event.recurrenceRule && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Repeat size={14} className="text-muted-foreground shrink-0" />
                <span>{describeRule(event.recurrenceRule, event.start)}</span>
              </div>
            )}

            {location && (
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <MapPin size={15} className="shrink-0" />
                <span className="min-w-0 break-words">{location}</span>
              </div>
            )}

            {event.meetingLink && (
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <LinkIcon size={15} className="shrink-0" />
                {meetingUrl ? (
                  <a
                    href={meetingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 break-all font-medium text-primary hover:underline"
                  >
                    {event.meetingLink}
                  </a>
                ) : (
                  <span className="min-w-0 break-all">{event.meetingLink}</span>
                )}
              </div>
            )}

            {description && (
              <p className="whitespace-pre-wrap break-words text-xs text-foreground">{description}</p>
            )}

            {/* Host Indicator */}
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Crown size={15} className="text-amber-500 shrink-0" />
              <span>{isOrganizer ? "You" : (event.organizerEmail || "Organizer")}</span>
            </div>

            {/* Dotted Divider */}
            <div className="border-b border-dashed border-border my-3" />

            {/* Host Status Subtext */}
            <div className="text-xs text-foreground font-medium">
              {isOrganizer ? (
                <span>You&apos;re the host of this meeting. Get started!</span>
              ) : currentUserStatus === "TENTATIVE" ? (
                <span className="text-warning font-semibold">You may attend this event.</span>
              ) : currentUserStatus === "ACCEPTED" ? (
                <span className="text-success font-semibold">✓ You have accepted this invitation.</span>
              ) : currentUserStatus === "DECLINED" ? (
                <span className="text-destructive font-semibold">✕ You declined this invitation.</span>
              ) : isFromZoho && !currentUserAttendee ? (
                <span>This event is in your Zoho Calendar.</span>
              ) : (
                <span>You are invited to participate in this event.</span>
              )}
            </div>
          </div>

          {/* Attendees Summary Section */}
          <div className="space-y-4 pt-2">
            <div className="flex items-center justify-between text-xs font-semibold text-foreground">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-foreground font-bold">Attendees -</span>
                <span className="text-success font-semibold">{acceptedCount} Accepted</span>
                <span className="text-muted-foreground">|</span>
                <span className="text-destructive font-semibold">{declinedCount} Declined</span>
                <span className="text-muted-foreground">|</span>
                <span className="text-warning font-semibold">{tentativeCount} May attend</span>
                <span className="text-muted-foreground">|</span>
                <span className="text-muted-foreground">{pendingCount} Yet to decide</span>
              </div>
            </div>

            {/* Attendee List */}
            <div className="space-y-2.5">
              {attendees.length > 0 ? (
                attendees.map((a, idx) => {
                  const nameStr = a.email.split("@")[0].replace(".", " ");
                  const initials = nameStr
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2);

                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-xl border border-border bg-background/50 p-3 hover:bg-accent/40 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Avatar */}
                        <UserAvatar
                          email={a.email}
                          title=""
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-foreground border border-border"
                        >
                          {initials || <UserIcon size={16} />}
                        </UserAvatar>

                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-foreground truncate">
                            <UserName email={a.email}>{nameStr}</UserName>
                          </p>
                          <p className="text-xs text-muted-foreground truncate">
                            {a.email}
                          </p>
                        </div>
                      </div>

                      {/* Status pill */}
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-full border border-border bg-muted/80 text-muted-foreground uppercase tracking-wider">
                        {a.status || "NEEDS_ACTION"}
                      </span>
                    </div>
                  );
                })
              ) : (
                <p className="text-xs text-muted-foreground italic">No attendees added yet.</p>
              )}
            </div>
          </div>

          {respondError && (
            <p className="text-xs text-destructive bg-destructive/10 p-2.5 rounded border border-destructive/20">
              {respondError}
            </p>
          )}
          {deleteState.message && (
            <p className="text-xs text-destructive bg-destructive/10 p-2.5 rounded border border-destructive/20">
              {deleteState.message}
            </p>
          )}
        </div>

        {/* Action Footer */}
        <div className="bg-background border-t border-border px-6 py-4 flex items-center justify-end gap-3">
          {isFromZoho && (
            <p className="mr-auto text-xs text-muted-foreground">
              This event was created in Zoho Calendar. Change or answer it there.
            </p>
          )}

          {/* The current answer is highlighted; picking another one changes it. */}
          {canRespond &&
            RESPONSES.map(({ response, status, label, activeClass }) => {
              const isCurrent = currentUserStatus === status;
              return (
                <button
                  key={response}
                  type="button"
                  aria-pressed={isCurrent}
                  disabled={respondPending || isCurrent}
                  onClick={() => respond(response, status)}
                  className={`flex items-center gap-1.5 rounded-full border px-5 py-2 text-xs font-semibold transition-colors ${
                    isCurrent
                      ? activeClass
                      : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                  }`}
                >
                  {respondPending && pendingResponse === response && <Loader2 size={13} className="animate-spin" />}
                  {label}
                </button>
              );
            })}

          {isOrganizer && !isFromZoho && (
            <>
              <button
                type="button"
                onClick={onEdit}
                className="flex items-center gap-1.5 rounded-full border border-border bg-card px-5 py-2 text-xs font-semibold text-foreground hover:bg-accent transition-colors"
              >
                <Pencil size={13} /> Update Meeting
              </button>
              <form
                action={(formData) => {
                  const confirmMessage = event.recurrenceRule
                    ? "This is a recurring event. Deleting it will remove the entire series. Continue?"
                    : "Are you sure you want to delete this event?";
                  if (confirm(confirmMessage)) {
                    deleteAction(formData);
                  }
                }}
              >
                <input type="hidden" name="eventId" value={event.id} />
                <input type="hidden" name="etag" value={event.etag} />
                <button
                  type="submit"
                  disabled={deletePending}
                  className="flex items-center gap-1.5 rounded-full bg-destructive/10 border border-destructive/30 px-5 py-2 text-xs font-semibold text-destructive hover:bg-destructive/20 disabled:opacity-50 transition-all cursor-pointer"
                >
                  {deletePending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} {deletePending ? "Deleting…" : "Delete"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}


