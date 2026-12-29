"use client";

import { usePageViewState } from "@/lib/navigation/use-url-state";
import { useMemo, useState, useEffect } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useNavigationStore } from "@/stores/navigation-store";
import { ChevronLeft, ChevronRight, Plus, Calendar as CalendarIcon } from "lucide-react";
import { ConnectZohoBanner } from "./connect-zoho-banner";
import { CalendarWeekView } from "./calendar-week-view";
import { CalendarMonthView } from "./calendar-month-view";
import { EventDialog } from "./event-dialog";
import { EventDetailPopover } from "./event-detail-popover";
import { addMonthsClamped, CALENDAR_TIMEZONE, DAY_MS, getWeekDays } from "../utils";
import type { CalendarEventView, ZohoConnectionStatus } from "../queries";

type InternalUser = { id: string; name: string | null; email: string };

type Props = {
  events: CalendarEventView[];
  connectionStatus: ZohoConnectionStatus;
  internalUsers: InternalUser[];
  view: "week" | "month";
  anchorDateIso: string;
  currentUserId: string;
  currentUserEmail: string;
  connectedBanner?: boolean;
  errorBanner?: string;
};

/** Every occurrence of a repeating event has the same id, so the opened one is remembered with its start. */
function occurrenceKey(event: CalendarEventView): string {
  return `${event.id}|${event.start.getTime()}`;
}

/** The occurrence with that key; if its time has changed since, any occurrence of the same event. */
function findByOccurrenceKey(events: CalendarEventView[], key: string): CalendarEventView | undefined {
  const id = key.split("|")[0];
  return events.find((e) => occurrenceKey(e) === key) ?? events.find((e) => e.id === id);
}

export function CalendarWorkspace({
  events: initialEvents,
  connectionStatus,
  internalUsers,
  view,
  anchorDateIso,
  currentUserId,
  currentUserEmail,
  connectedBanner,
  errorBanner,
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const anchorDate = useMemo(() => new Date(anchorDateIso), [anchorDateIso]);

  // Local state for client-side events
  const [localEvents, setLocalEvents] = useState<CalendarEventView[]>(initialEvents);
  // The open event (details popup) and the create/edit dialog are remembered by id / ISO time (JSON-safe),
  // so leaving the page or refreshing comes back to them.
  const [selectedEventId, setSelectedEventId] = usePageViewState<string | null>("CalendarWorkspace:selectedEventId", null);
  const selectedEvent = useMemo(
    () => (selectedEventId ? findByOccurrenceKey(localEvents, selectedEventId) ?? null : null),
    [selectedEventId, localEvents]
  );
  const setSelectedEvent = (e: CalendarEventView | null) => setSelectedEventId(e ? occurrenceKey(e) : null);
  const [dialogState, setDialogState] = usePageViewState<{
    mode: "create" | "edit";
    defaultStartIso?: string;
    eventId?: string;
  } | null>("CalendarWorkspace:dialog", null);
  const dialog = useMemo(() => {
    if (!dialogState) return null;
    const event = dialogState.eventId ? findByOccurrenceKey(localEvents, dialogState.eventId) : undefined;
    // An event that's no longer loaded (deleted, other week) can't be edited — drop the dialog.
    if (dialogState.mode === "edit" && !event) return null;
    return {
      mode: dialogState.mode,
      defaultStart: dialogState.defaultStartIso ? new Date(dialogState.defaultStartIso) : undefined,
      event,
    };
  }, [dialogState, localEvents]);
  const setDialog = (d: { mode: "create" | "edit"; defaultStart?: Date; event?: CalendarEventView } | null) =>
    setDialogState(d && { mode: d.mode, defaultStartIso: d.defaultStart?.toISOString(), eventId: d.event && occurrenceKey(d.event) });

  // Keep localEvents in sync with server revalidation
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalEvents(initialEvents);
  }, [initialEvents]);

  // Opened from an invite notification (?event=…): show that event's details once. The link is then
  // swapped for a plain dated one, so closing the details and refreshing doesn't reopen them.
  const focusEventId = useSearchParams().get("event");
  useEffect(() => {
    if (!focusEventId) return;
    const open = () => {
      // The page picked its date from the event, so the key points at the right occurrence.
      const target = findByOccurrenceKey(initialEvents, `${focusEventId}|${anchorDate.getTime()}`);
      if (target) {
        setDialogState(null);
        setSelectedEventId(occurrenceKey(target));
      }
      const params = new URLSearchParams({ view, date: anchorDateIso });
      window.history.replaceState(null, "", `${pathname}?${params.toString()}`);
    };
    // On a full page load the remembered state is restored first, or it would overwrite this.
    if (useNavigationStore.persist.hasHydrated()) open();
    else return useNavigationStore.persist.onFinishHydration(open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusEventId]);

  function handleEventResponded(eventId: string, newStatus: string) {
    setLocalEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== eventId) return ev;
        const attendees = (ev.attendees || []).map((a) =>
          a.email.toLowerCase() === currentUserEmail.toLowerCase()
            ? { ...a, status: newStatus }
            : a,
        );
        const hasUser = attendees.some((a) => a.email.toLowerCase() === currentUserEmail.toLowerCase());
        const finalAttendees = hasUser
          ? attendees
          : [...attendees, { email: currentUserEmail, status: newStatus }];

        return { ...ev, attendees: finalAttendees };
      }),
    );
  }

  // Computed Date Range Text (e.g. "26 Jul - 01 Aug 2026")
  const weekDays = useMemo(() => getWeekDays(anchorDate), [anchorDate]);
  const dateRangeLabel = useMemo(() => {
    const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-US", { ...options, timeZone: CALENDAR_TIMEZONE }).format(date);
    if (view === "month") return format(anchorDate, { month: "long", year: "numeric" });
    const startStr = format(weekDays[0], { day: "2-digit", month: "short" });
    const endStr = format(weekDays[6], { day: "2-digit", month: "short", year: "numeric" });
    return `${startStr} - ${endStr}`;
  }, [view, anchorDate, weekDays]);

  function navigateTo(targetView: "week" | "month", date: Date) {
    const params = new URLSearchParams({ view: targetView, date: date.toISOString() });
    router.push(`${pathname}?${params.toString()}`);
  }

  function step(direction: -1 | 1) {
    navigateTo(
      view,
      view === "month"
        ? addMonthsClamped(anchorDate, direction)
        : new Date(anchorDate.getTime() + direction * 7 * DAY_MS),
    );
  }

  return (
    <div className="flex h-full flex-col bg-background text-foreground overflow-hidden font-sans">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between border-b border-border bg-card px-6 py-3.5 shadow-2xs">
        <div className="flex items-center gap-4">
          {/* <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary border border-primary/20">
              <CalendarIcon size={18} />
            </div>
            <h1 className="text-base font-bold text-foreground tracking-tight">Calendar</h1>
          </div> */}

          {/* <div className="h-5 w-[1px] bg-border" /> */}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo(view, new Date())}
              className="rounded-lg border border-border bg-secondary px-3 py-1 text-xs font-semibold text-primary hover:bg-accent transition-all"
            >
              Today
            </button>

            <div className="flex items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5">
              <button
                type="button"
                onClick={() => step(-1)}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                aria-label="Previous"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
                aria-label="Next"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <span className="text-sm font-semibold text-foreground pl-1">{dateRangeLabel}</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Zoho Connection Status Badge or Connect Button commented out */}
          {/* {connectionStatus.connected ? (
            <div className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-3 py-1 text-xs font-medium text-success">
              <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
              <span className="truncate max-w-[180px]">
                Zoho: {connectionStatus.zohoEmail ?? "Connected"}
              </span>
            </div>
          ) : (
            <a
              href="/api/auth/zoho/login"
              className="flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/20 transition-all"
            >
              <CalendarIcon size={14} /> Connect Zoho Calendar
            </a>
          )} */}

          {/* View Toggle */}
          <div className="flex rounded-xl border border-border bg-muted p-0.5">
            <button
              type="button"
              onClick={() => navigateTo("week", anchorDate)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition-all ${view === "week"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
                }`}
            >
              Week
            </button>
            <button
              type="button"
              onClick={() => navigateTo("month", anchorDate)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition-all ${view === "month"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
                }`}
            >
              Month
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDialog({ mode: "create", defaultStart: new Date() })}
            className="flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-90 active:scale-95 transition-all"
          >
            <Plus size={15} /> Create Event
          </button>
        </div>
      </div>

      {connectedBanner && (
        <div className="border-b border-success/20 bg-success/10 px-6 py-2 text-xs font-medium text-success flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
          Zoho Calendar connected{connectionStatus.zohoEmail ? ` as ${connectionStatus.zohoEmail}` : ""}.
        </div>
      )}
      {errorBanner && (
        <div className="border-b border-destructive/20 bg-destructive/10 px-6 py-2 text-xs font-medium text-destructive flex items-center justify-between">
          <span>Failed to connect Zoho Calendar: {errorBanner}</span>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/api/auth/zoho/login" className="underline font-semibold hover:opacity-80">
            Try again
          </a>
        </div>
      )}

      {/* Main View Grid */}
      <div className="flex-1 overflow-hidden relative">
        {view === "week" ? (
          <CalendarWeekView
            anchorDate={anchorDate}
            events={localEvents}
            onSelectEvent={setSelectedEvent}
            onSelectSlot={(start) => setDialog({ mode: "create", defaultStart: start })}
          />
        ) : (
          <CalendarMonthView
            anchorDate={anchorDate}
            events={localEvents}
            onSelectEvent={setSelectedEvent}
            onSelectSlot={(start) => setDialog({ mode: "create", defaultStart: start })}
          />
        )}
      </div>

      {selectedEvent && !dialog && (
        <EventDetailPopover
          event={selectedEvent}
          currentUserEmail={currentUserEmail}
          onClose={() => setSelectedEvent(null)}
          onEdit={() => {
            setDialog({ mode: "edit", event: selectedEvent });
          }}
          onRespond={(status) => handleEventResponded(selectedEvent.id, status)}
        />
      )}

      {dialog && (
        <EventDialog
          mode={dialog.mode}
          event={dialog.event}
          defaultStart={dialog.defaultStart}
          internalUsers={internalUsers}
          currentUserId={currentUserId}
          onClose={() => {
            setDialog(null);
            setSelectedEvent(null);
          }}
        />
      )}
    </div>
  );
}


