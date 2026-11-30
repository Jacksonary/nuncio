import { describe, expect, it } from "vitest";
import { nextTabId, type TabItem } from "./Tabs";

const items: TabItem[] = [
  { id: "a", label: "A" },
  { id: "b", label: "B", disabled: true },
  { id: "c", label: "C" },
  { id: "d", label: "D" },
];

const enabled = items.filter((item) => !item.disabled);

describe("Tabs roving focus", () => {
  it("skips disabled tabs and wraps in both directions", () => {
    expect(nextTabId(enabled, "a", "next")).toBe("c");
    expect(nextTabId(enabled, "c", "next")).toBe("d");
    expect(nextTabId(enabled, "d", "next")).toBe("a");
    expect(nextTabId(enabled, "a", "previous")).toBe("d");
    expect(nextTabId(enabled, "d", "previous")).toBe("c");
  });

  it("moves to the first/last tab for Home and End", () => {
    expect(nextTabId(enabled, "c", "first")).toBe("a");
    expect(nextTabId(enabled, "c", "last")).toBe("d");
  });

  it("starts at the first tab when the current value is not enabled", () => {
    // The active tab was disabled or no longer exists: index would be -1, and
    // naively adding one used to land on the second tab.
    expect(nextTabId(enabled, "b", "next")).toBe("a");
    expect(nextTabId(enabled, "gone", "next")).toBe("a");
    expect(nextTabId([], "a", "next")).toBeNull();
  });

  it("starts at the last tab when the current value is not enabled", () => {
    expect(nextTabId(enabled, "b", "previous")).toBe("d");
    expect(nextTabId(enabled, "gone", "previous")).toBe("d");
    expect(nextTabId([], "a", "previous")).toBeNull();
  });

  it("returns no target for an empty tab list", () => {
    expect(nextTabId([], "a", "first")).toBeNull();
    expect(nextTabId([], "a", "last")).toBeNull();
  });
});
