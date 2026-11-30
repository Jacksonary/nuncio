/**
 * Calendar module entry point: Windows 11 Calendar-style mini month + calendar
 * list sidebar, hand-written day / work-week / week / month / year / agenda
 * views, event peek, full editor, quick create and recurring-event scopes.
 */
import { CalendarLtr24Regular } from "@fluentui/react-icons";
import type { ModuleDefinition } from "@/app/moduleTypes";
import type { AppSettings, Calendar, CalendarView } from "@/ipc/types";
import type { HotkeyDefinition } from "@/lib/hotkeys";
import { queryClient } from "@/lib/queryClient";
import { queryKeys } from "@/lib/queryKeys";
import { useShellStore } from "@/lib/store";
import { DEFAULT_SETTINGS } from "@/lib/useSettings";
import { CalendarSidebar } from "./Sidebar";
import { CalendarMain } from "./Main";
import { cachedEventCalendarId } from "./actions";
import { isCalendarReadOnly } from "./permissions";
import {
  DEFAULT_CALENDAR_SETTINGS,
  addMinutes,
  formatDateOnly,
  parseDateOnly,
  shiftView,
  startOfDayLocal,
  type CalendarSettings,
} from "./dates";
import { nextHalfHour } from "./model";
import { useCalendarUiStore } from "./uiStore";

function readCalendarSettings(): CalendarSettings {
  const settings =
    queryClient.getQueryData<AppSettings>(queryKeys.settings()) ?? DEFAULT_SETTINGS;
  return { ...DEFAULT_CALENDAR_SETTINGS, ...settings.calendar };
}

function defaultCalendarId(): string | null {
  const list = queryClient.getQueryData<Calendar[]>(queryKeys.calendars()) ?? [];
  const writable = list.filter((calendar) => !calendar.isReadOnly);
  return (
    writable.find((calendar) => calendar.isVisible)?.id ?? writable[0]?.id ?? null
  );
}

/** New event at the next half hour with the configured default duration. */
function startNewEvent(): void {
  const settings = readCalendarSettings();
  const start = nextHalfHour(new Date());
  const duration = Math.max(15, settings.defaultEventDurationMinutes);
  useCalendarUiStore.getState().openCreate({
    start,
    end: addMinutes(start, duration),
    allDay: false,
    calendarId: defaultCalendarId(),
  });
}

function currentAnchor(): Date {
  const selection = useShellStore.getState().selection.calendar;
  return parseDateOnly(selection.date) ?? startOfDayLocal(new Date());
}

function currentView(): CalendarView {
  const selection = useShellStore.getState().selection.calendar;
  return selection.view ?? readCalendarSettings().defaultView;
}

function setView(view: CalendarView): void {
  useShellStore.getState().setSelection("calendar", { view });
}

function goToday(): void {
  useShellStore.getState().setSelection("calendar", {
    date: formatDateOnly(startOfDayLocal(new Date())),
  });
}

function stepPeriod(direction: 1 | -1): void {
  const settings = readCalendarSettings();
  const next = shiftView(currentView(), currentAnchor(), direction, settings);
  useShellStore.getState().setSelection("calendar", { date: formatDateOnly(next) });
}

/** The selected event's calendar is read-only, so Delete must be a silent no-op. */
function selectedEventInReadOnlyCalendar(): boolean {
  const { eventId, instanceStart } = useShellStore.getState().selection.calendar;
  if (!eventId) return false;
  const calendarId = cachedEventCalendarId(eventId, instanceStart);
  if (!calendarId) return false;
  const calendars =
    queryClient.getQueryData<Calendar[]>(queryKeys.calendars()) ?? [];
  const calendar = calendars.find((item) => item.id === calendarId);
  return isCalendarReadOnly(calendar);
}

function deleteSelected(): void {
  if (!useShellStore.getState().selection.calendar.eventId) return;
  if (selectedEventInReadOnlyCalendar()) return;
  useCalendarUiStore.getState().requestDeleteSelected();
}

/**
 * Modal safety: the window-level shortcut listener still runs while a dialog
 * holds focus, so shortcuts must not act on the calendar behind it.
 */
function noDialogOpen(): boolean {
  if (useCalendarUiStore.getState().editor) return false;
  return document.querySelector('[role="dialog"], [role="alertdialog"]') === null;
}

const hotkeys: HotkeyDefinition[] = [
  {
    id: "calendar.view.day",
    keys: "Mod+Shift+D",
    handler: () => setView("day"),
    enabled: noDialogOpen,
  },
  {
    id: "calendar.view.workWeek",
    keys: "Mod+Shift+E",
    handler: () => setView("workWeek"),
    enabled: noDialogOpen,
  },
  {
    id: "calendar.view.week",
    keys: "Mod+Shift+W",
    handler: () => setView("week"),
    enabled: noDialogOpen,
  },
  {
    id: "calendar.view.month",
    keys: "Mod+Shift+M",
    handler: () => setView("month"),
    enabled: noDialogOpen,
  },
  {
    id: "calendar.view.year",
    keys: "Mod+Shift+Y",
    handler: () => setView("year"),
    enabled: noDialogOpen,
  },
  {
    id: "calendar.view.agenda",
    keys: "Mod+Shift+A",
    handler: () => setView("agenda"),
    enabled: noDialogOpen,
  },
  { id: "calendar.today", keys: "T", handler: goToday, enabled: noDialogOpen },
  {
    id: "calendar.previous",
    keys: "ArrowLeft",
    handler: () => stepPeriod(-1),
    enabled: noDialogOpen,
    preventDefault: true,
  },
  {
    id: "calendar.next",
    keys: "ArrowRight",
    handler: () => stepPeriod(1),
    enabled: noDialogOpen,
    preventDefault: true,
  },
  {
    id: "calendar.newEvent",
    keys: "Mod+N",
    handler: startNewEvent,
    enabled: noDialogOpen,
    preventDefault: true,
  },
  {
    id: "calendar.deleteEvent",
    keys: "Delete",
    handler: deleteSelected,
    enabled: noDialogOpen,
    preventDefault: true,
  },
];

export const calendarModule: ModuleDefinition = {
  id: "calendar",
  labelKey: "shell.calendar",
  Icon: CalendarLtr24Regular,
  Sidebar: CalendarSidebar,
  Main: CalendarMain,
  onNew: startNewEvent,
  hotkeys,
};

export default calendarModule;
