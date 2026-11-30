import { describe, expect, it } from "vitest";
import type { Attendee, Calendar, CalendarEvent } from "@/ipc/types";
import {
  canDeleteEvent,
  canDragEvent,
  canEditEvent,
  canManageCalendar,
  canRespondToEvent,
  isCalendarReadOnly,
} from "@/modules/calendar/permissions";

function makeCalendar(overrides: Partial<Calendar> = {}): Calendar {
  return {
    id: "cal",
    accountId: "acc",
    name: "Calendar",
    color: "#0078D4",
    isReadOnly: false,
    isVisible: true,
    isDefault: false,
    subscriptionUrl: null,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: "e1",
    calendarId: "cal",
    accountId: "acc",
    uid: "uid",
    title: "Event",
    location: "",
    description: "",
    start: "2026-11-12T09:00:00+08:00",
    end: "2026-11-12T10:00:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    recurrence: null,
    seriesId: null,
    recurrenceId: null,
    status: "confirmed",
    showAs: "busy",
    isPrivate: false,
    organizer: null,
    attendees: [],
    reminders: [],
    isOrganizer: false,
    myResponse: null,
    onlineMeetingUrl: null,
    color: null,
    updatedAt: null,
    ...overrides,
  };
}

const attendee: Attendee = {
  email: "a@example.com",
  name: null,
  role: "required",
  status: "needsAction",
};

describe("calendar read-only rules", () => {
  it("treats a missing calendar as writable while the list loads", () => {
    expect(isCalendarReadOnly(undefined)).toBe(false);
    expect(canEditEvent(makeEvent(), undefined)).toBe(true);
    expect(canDeleteEvent(makeEvent(), undefined)).toBe(true);
  });

  it("blocks editing and deleting on a read-only calendar", () => {
    const calendar = makeCalendar({ isReadOnly: true });
    expect(canEditEvent(makeEvent(), calendar)).toBe(false);
    expect(canDeleteEvent(makeEvent(), calendar)).toBe(false);
  });

  it("allows editing and deleting on a writable calendar", () => {
    const calendar = makeCalendar();
    expect(canEditEvent(makeEvent(), calendar)).toBe(true);
    expect(canDeleteEvent(makeEvent(), calendar)).toBe(true);
  });

  it("still allows deleting a cancelled event from a writable calendar", () => {
    expect(canDeleteEvent(makeEvent({ status: "cancelled" }), makeCalendar())).toBe(true);
  });
});

describe("calendar drag rules", () => {
  it("allows dragging confirmed events on a writable calendar", () => {
    expect(canDragEvent(makeEvent(), makeCalendar())).toBe(true);
  });

  it("blocks dragging on a read-only calendar", () => {
    expect(canDragEvent(makeEvent(), makeCalendar({ isReadOnly: true }))).toBe(false);
  });

  it("blocks dragging a cancelled event even on a writable calendar", () => {
    expect(canDragEvent(makeEvent({ status: "cancelled" }), makeCalendar())).toBe(false);
  });
});

describe("calendar management rules", () => {
  it("allows managing writable calendars", () => {
    expect(canManageCalendar(makeCalendar())).toBe(true);
  });

  it("blocks managing provider-managed read-only calendars", () => {
    expect(canManageCalendar(makeCalendar({ isReadOnly: true }))).toBe(false);
  });

  it("allows renaming, recoloring and removing a read-only subscription", () => {
    expect(
      canManageCalendar(
        makeCalendar({ isReadOnly: true, subscriptionUrl: "webcal://example.com/a.ics" }),
      ),
    ).toBe(true);
  });
});

describe("RSVP rules", () => {
  it("shows responses for an attendee on a confirmed event", () => {
    expect(canRespondToEvent(makeEvent({ attendees: [attendee] }))).toBe(true);
  });

  it("hides responses from the organizer", () => {
    expect(
      canRespondToEvent(makeEvent({ isOrganizer: true, attendees: [attendee] })),
    ).toBe(false);
  });

  it("hides responses when there are no attendees", () => {
    expect(canRespondToEvent(makeEvent({ attendees: [] }))).toBe(false);
  });

  it("hides responses for a cancelled event", () => {
    expect(
      canRespondToEvent(makeEvent({ status: "cancelled", attendees: [attendee] })),
    ).toBe(false);
  });
});
