/**
 * Calendar permission rules shared by hotkeys, the peek, the editor and the
 * views. They are pure so the UI decisions can be unit-tested without React
 * or the IPC layer.
 *
 * A missing calendar is treated as writable: the event is already on screen,
 * and the backend still rejects writes to a read-only calendar. This keeps the
 * UI from flickering disabled while the calendar list is loading.
 */
import type { Calendar, CalendarEvent } from "@/ipc/types";
import type { CalendarEventLike } from "./model";

export function isCalendarReadOnly(calendar: Calendar | null | undefined): boolean {
  return Boolean(calendar?.isReadOnly);
}

/**
 * Subscription calendars are read-only for their *events*, but the calendar
 * itself can still be renamed, recolored and removed. Only a read-only
 * calendar without a subscription URL is managed by its provider.
 */
export function canManageCalendar(calendar: Calendar): boolean {
  return !calendar.isReadOnly || calendar.subscriptionUrl !== null;
}

/** Read-only calendars cannot open the editor on their events. */
export function canEditEvent(
  _event: CalendarEventLike,
  calendar: Calendar | null | undefined,
): boolean {
  return !isCalendarReadOnly(calendar);
}

/** Deleting an event (including a cancelled one) needs a writable calendar. */
export function canDeleteEvent(
  _event: CalendarEventLike,
  calendar: Calendar | null | undefined,
): boolean {
  return !isCalendarReadOnly(calendar);
}

/** Drag-to-move and drag-to-resize are write operations on a live event. */
export function canDragEvent(
  event: CalendarEventLike,
  calendar: Calendar | null | undefined,
): boolean {
  return !isCalendarReadOnly(calendar) && event.status !== "cancelled";
}

/** Organizers and cancelled events have nothing to RSVP to. */
export function canRespondToEvent(
  event: Pick<CalendarEvent, "isOrganizer" | "attendees" | "status">,
): boolean {
  return !event.isOrganizer && event.attendees.length > 0 && event.status !== "cancelled";
}
