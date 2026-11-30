import { describe, expect, it } from "vitest";
import type { AppModule, SyncModule } from "@/ipc/types";
import { newActionUnavailableKey, syncTargetFor } from "./Shell";

describe("syncTargetFor", () => {
  it.each<[AppModule, SyncModule]>([
    ["mail", "mail"],
    ["calendar", "calendar"],
    ["people", "contacts"],
    ["todo", "tasks"],
  ])("maps the %s module to the %s sync module", (module, expected) => {
    expect(syncTargetFor(module)).toBe(expected);
  });
});

describe("newActionUnavailableKey", () => {
  const writable = { isReadOnly: false };
  const readOnly = { isReadOnly: true };

  it("blocks new events when only read-only calendars are cached", () => {
    expect(newActionUnavailableKey("calendar", [], undefined)).toBe(
      "shell.newEventUnavailable",
    );
    expect(newActionUnavailableKey("calendar", [readOnly], undefined)).toBe(
      "shell.newEventUnavailable",
    );
    expect(newActionUnavailableKey("calendar", [readOnly, writable], undefined)).toBeNull();
    expect(newActionUnavailableKey("calendar", [writable], undefined)).toBeNull();
  });

  it("blocks new contacts when only read-only address books are cached", () => {
    expect(newActionUnavailableKey("people", undefined, [])).toBe(
      "shell.newContactUnavailable",
    );
    expect(newActionUnavailableKey("people", undefined, [readOnly])).toBe(
      "shell.newContactUnavailable",
    );
    expect(newActionUnavailableKey("people", undefined, [readOnly, writable])).toBeNull();
  });

  it("stays enabled while the target list has not loaded", () => {
    expect(newActionUnavailableKey("calendar", undefined, undefined)).toBeNull();
    expect(newActionUnavailableKey("people", undefined, undefined)).toBeNull();
  });

  it("never blocks mail or to-do actions", () => {
    expect(newActionUnavailableKey("mail", [], [])).toBeNull();
    expect(newActionUnavailableKey("todo", [], [])).toBeNull();
  });
});
