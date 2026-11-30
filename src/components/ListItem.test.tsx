import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ListItem, type ListItemProps } from "./ListItem";

const render = (props: Partial<ListItemProps> = {}) =>
  renderToStaticMarkup(<ListItem primary="Row" {...props} />);

describe("ListItem interactivity", () => {
  it("is a keyboard-operable button when it only has a double-click action", () => {
    const html = render({ onDoubleClick: () => {} });
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).not.toContain("aria-disabled");
  });

  it("does not expose a disabled row as an interactive button", () => {
    const html = render({ onClick: () => {}, onDoubleClick: () => {}, disabled: true });
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain('role="button"');
    expect(html).not.toContain("tabindex");
  });

  it("keeps non-interactive rows out of the tab order", () => {
    const html = render();
    expect(html).not.toContain("tabindex");
    expect(html).not.toContain('role="button"');
  });
});
