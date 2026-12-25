import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_DETAIL_LENGTH,
  MAX_TARGET_LENGTH,
  describeExternalLink,
  enqueueExternalLinkRequest,
  getExternalLinkRequests,
  removeExternalLinkRequest,
  resetExternalLinkRequests,
  subscribeExternalLinkRequests,
} from "@/lib/externalLink";

describe("describeExternalLink", () => {
  it("keeps scheme and host and hides query contents", () => {
    const display = describeExternalLink(
      "https://github.com/Jacksonary/nuncio/actions/runs/123?email_token=super-secret#job",
    );
    expect(display).toMatchObject({
      kind: "web",
      scheme: "https",
      origin: "https://github.com",
      target: "github.com",
      detail: "/Jacksonary/nuncio/actions/runs/123?…#…",
      truncated: true,
    });
    // The token must never reach the display data (and thus the DOM).
    expect(JSON.stringify(display)).not.toContain("super-secret");
    expect(JSON.stringify(display)).not.toContain("email_token");
  });

  it("keeps an explicit port in the origin", () => {
    const display = describeExternalLink("http://localhost:8080/path/to/page");
    expect(display.origin).toBe("http://localhost:8080");
    expect(display.target).toBe("localhost:8080");
    expect(display.detail).toBe("/path/to/page");
    expect(display.truncated).toBe(false);
  });

  it("drops the bare root slash and omits missing details", () => {
    const display = describeExternalLink("https://example.com/");
    expect(display.origin).toBe("https://example.com");
    expect(display.detail).toBe("");
    expect(display.truncated).toBe(false);
  });

  it("marks hidden query or fragment without showing their values", () => {
    const queryOnly = describeExternalLink("https://example.com/?token=abc");
    expect(queryOnly.detail).toBe("?…");
    expect(queryOnly.truncated).toBe(true);

    const hashOnly = describeExternalLink("https://example.com/page#section");
    expect(hashOnly.detail).toBe("/page#…");
    expect(hashOnly.truncated).toBe(true);
    expect(JSON.stringify(hashOnly)).not.toContain("section");
  });

  it("handles calendar subscription schemes", () => {
    const display = describeExternalLink("webcal://calendar.example.com/feed.ics");
    expect(display).toMatchObject({
      kind: "web",
      scheme: "webcal",
      origin: "webcal://calendar.example.com",
      target: "calendar.example.com",
      detail: "/feed.ics",
      truncated: false,
    });
  });

  it("normalizes case in scheme and host", () => {
    const display = describeExternalLink("HTTPS://GitHub.COM/Owner/Repo");
    expect(display.origin).toBe("https://github.com");
    expect(display.detail).toBe("/Owner/Repo");
  });

  it("shows a mailto address and hides its query", () => {
    const display = describeExternalLink(
      "mailto:user@example.com?subject=A%20very%20long%20subject&body=secret",
    );
    expect(display).toMatchObject({
      kind: "mail",
      scheme: "mailto",
      origin: "mailto:",
      target: "user@example.com",
      detail: "",
      truncated: true,
    });
    expect(JSON.stringify(display)).not.toContain("secret");
    expect(JSON.stringify(display)).not.toContain("subject");
  });

  it("decodes a percent-encoded mailto address", () => {
    const display = describeExternalLink("mailto:user%2Btag@example.com");
    expect(display.target).toBe("user+tag@example.com");
    expect(display.truncated).toBe(false);
  });

  it("truncates a long path to a bounded string", () => {
    const longPath = `/${"segment/".repeat(80)}end`;
    const display = describeExternalLink(`https://example.com${longPath}`);
    expect(display.detail.length).toBeLessThanOrEqual(MAX_DETAIL_LENGTH);
    expect(display.detail.endsWith("…")).toBe(true);
    expect(display.detail.startsWith("/segment/")).toBe(true);
    expect(display.truncated).toBe(true);
    expect(display.origin).toBe("https://example.com");
  });

  it("truncates a long mailto address", () => {
    const address = `${"a".repeat(120)}@example.com`;
    const display = describeExternalLink(`mailto:${address}`);
    expect(display.target.length).toBeLessThanOrEqual(MAX_TARGET_LENGTH);
    expect(display.target.endsWith("…")).toBe(true);
    expect(display.truncated).toBe(true);
  });

  it("falls back to bounded raw text for an unparseable value", () => {
    const short = describeExternalLink("not a url");
    expect(short.origin).toBe("");
    expect(short.detail).toBe("not a url");
    expect(short.truncated).toBe(false);

    const long = describeExternalLink("x".repeat(MAX_DETAIL_LENGTH + 50));
    expect(long.detail.length).toBeLessThanOrEqual(MAX_DETAIL_LENGTH);
    expect(long.detail.endsWith("…")).toBe(true);
    expect(long.truncated).toBe(true);
  });
});

describe("external link request queue", () => {
  beforeEach(() => {
    resetExternalLinkRequests();
  });

  it("keeps arrival order and ignores duplicate request ids", () => {
    enqueueExternalLinkRequest({ requestId: "r1", url: "https://a.example" });
    enqueueExternalLinkRequest({ requestId: "r2", url: "https://b.example" });
    enqueueExternalLinkRequest({ requestId: "r1", url: "https://a.example" });
    expect(getExternalLinkRequests().map((request) => request.requestId)).toEqual(["r1", "r2"]);
  });

  it("does not resurrect an answered request from a stale pending snapshot", () => {
    enqueueExternalLinkRequest({ requestId: "answered", url: "https://a.example" });
    removeExternalLinkRequest("answered");
    enqueueExternalLinkRequest({ requestId: "answered", url: "https://a.example" });
    expect(getExternalLinkRequests()).toEqual([]);
  });

  it("removes one request and notifies subscribers", () => {
    let notifications = 0;
    const unsubscribe = subscribeExternalLinkRequests(() => {
      notifications += 1;
    });
    enqueueExternalLinkRequest({ requestId: "r1", url: "https://a.example" });
    enqueueExternalLinkRequest({ requestId: "r2", url: "https://b.example" });
    removeExternalLinkRequest("r1");
    removeExternalLinkRequest("missing");
    expect(getExternalLinkRequests().map((request) => request.requestId)).toEqual(["r2"]);
    expect(notifications).toBe(3);

    unsubscribe();
    enqueueExternalLinkRequest({ requestId: "r3", url: "https://c.example" });
    expect(notifications).toBe(3);
  });
});
