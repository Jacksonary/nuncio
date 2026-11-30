import { useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import styles from "./Tabs.module.css";

export interface TabItem {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  count?: number;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  appearance?: "underline" | "pill";
  className?: string;
  ariaLabel?: string;
}

export type TabMove = "next" | "previous" | "first" | "last";

/**
 * Target tab for a roving-focus move. When `value` is not one of the enabled
 * tabs (it was hidden or disabled), right/down starts at the first tab and
 * left/up starts at the last, instead of skipping a tab from the -1 index.
 */
export function nextTabId(
  enabled: ReadonlyArray<Pick<TabItem, "id">>,
  value: string,
  move: TabMove,
): string | null {
  if (enabled.length === 0) return null;
  if (move === "first") return enabled[0].id;
  if (move === "last") return enabled[enabled.length - 1].id;
  const index = enabled.findIndex((item) => item.id === value);
  if (move === "next") {
    return enabled[index < 0 ? 0 : (index + 1) % enabled.length].id;
  }
  return enabled[index < 0 ? enabled.length - 1 : (index - 1 + enabled.length) % enabled.length]
    .id;
}

/** Pivot/tab strip with roving focus and arrow-key navigation. */
export function Tabs({
  items,
  value,
  onChange,
  appearance = "underline",
  className,
  ariaLabel,
}: TabsProps) {
  const id = useId();
  const refs = useRef(new Map<string, HTMLButtonElement | null>());
  const enabled = items.filter((item) => !item.disabled);

  const focusTab = (tabId: string) => {
    refs.current.get(tabId)?.focus();
    onChange(tabId);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (enabled.length === 0) return;
    const move = (tabMove: TabMove) => {
      const target = nextTabId(enabled, value, tabMove);
      if (target) focusTab(target);
    };
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault();
        move("next");
        break;
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault();
        move("previous");
        break;
      case "Home":
        event.preventDefault();
        move("first");
        break;
      case "End":
        event.preventDefault();
        move("last");
        break;
      default:
        break;
    }
  };

  return (
    <div
      className={cn(styles.tabs, appearance === "pill" ? styles.pill : styles.underline, className)}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            ref={(element) => {
              refs.current.set(item.id, element);
            }}
            id={`${id}-${item.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={`${id}-${item.id}-panel`}
            tabIndex={active ? 0 : -1}
            disabled={item.disabled}
            className={cn(styles.tab, active && styles.active)}
            onClick={() => onChange(item.id)}
          >
            {item.icon ? (
              <span className={styles.icon} aria-hidden="true">
                {item.icon}
              </span>
            ) : null}
            <span>{item.label}</span>
            {item.count !== undefined ? <span className={styles.count}>{item.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Helper for the panel side of a Tabs instance. */
export function tabPanelProps(baseId: string, tabId: string) {
  return {
    id: `${baseId}-${tabId}-panel`,
    role: "tabpanel" as const,
    "aria-labelledby": `${baseId}-${tabId}`,
    tabIndex: 0,
  };
}
