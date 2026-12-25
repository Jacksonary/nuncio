/**
 * External-link confirmation helpers.
 *
 * `describeExternalLink` turns an untrusted URL into bounded display data for
 * the in-app confirmation dialog: scheme + host stay visible, the path is
 * truncated, and query/hash contents (which often carry tokens) are replaced
 * by markers. The queue below holds requests emitted by the backend until the
 * dialog host answers them.
 */
import type { ExternalLinkRequest } from "@/ipc/types";

/** Longest path/detail shown before the pure truncation kicks in. */
export const MAX_DETAIL_LENGTH = 120;

/** Longest `mailto:` address shown before truncation. */
export const MAX_TARGET_LENGTH = 80;

export type ExternalLinkKind = "web" | "mail";

export interface ExternalLinkDisplay {
  kind: ExternalLinkKind;
  /** Lower-case scheme without the colon (`https`, `webcal`, `mailto`, …). */
  scheme: string;
  /** Scheme + host for web links (`https://github.com`), `mailto:` for mail. */
  origin: string;
  /** Host for web links, email address for mail links; empty when unknown. */
  target: string;
  /** Path (with hidden-query markers) for web links, empty for mail links. */
  detail: string;
  /** True when a path/address was shortened or query/hash contents hidden. */
  truncated: boolean;
}

function truncate(value: string, maxLength: number): { text: string; truncated: boolean } {
  if (value.length <= maxLength) return { text: value, truncated: false };
  return { text: `${value.slice(0, maxLength - 1)}…`, truncated: true };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Build display data for an external URL without ever echoing long query
 * strings. Parsing failures fall back to a bounded raw string.
 */
export function describeExternalLink(rawUrl: string): ExternalLinkDisplay {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
    const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : "";
    const cut = truncate(trimmed, MAX_DETAIL_LENGTH);
    return {
      kind: scheme === "mailto" ? "mail" : "web",
      scheme,
      origin: scheme ? `${scheme}:` : "",
      target: "",
      detail: cut.text,
      truncated: cut.truncated,
    };
  }

  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (scheme === "mailto") {
    const address = safeDecode(parsed.pathname).trim();
    const cut = truncate(address, MAX_TARGET_LENGTH);
    return {
      kind: "mail",
      scheme,
      origin: "mailto:",
      target: cut.text,
      detail: "",
      truncated: cut.truncated || parsed.search.length > 0 || parsed.hash.length > 0,
    };
  }

  const host = parsed.host || parsed.hostname;
  const origin = host ? `${scheme}://${host}` : `${scheme}:`;
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  // Query values and fragments can be arbitrarily long and may contain
  // tokens; keep only the fact that they exist.
  const markers = `${parsed.search.length > 1 ? "?…" : ""}${parsed.hash.length > 1 ? "#…" : ""}`;
  const cut = truncate(`${path}${markers}`, MAX_DETAIL_LENGTH);
  return {
    kind: "web",
    scheme,
    origin,
    target: host,
    detail: cut.text,
    truncated: cut.truncated || markers.length > 0,
  };
}

/* ─────────────────────── Request queue (window-local) ─────────────────────── */

let pendingRequests: ExternalLinkRequest[] = [];
const listeners = new Set<() => void>();

/**
 * Requests that were already answered. A mount-time `external_link_pending`
 * response can arrive after the user answered the event-delivered copy; this
 * keeps that stale snapshot from resurrecting the dialog. Bounded so a long
 * session cannot grow it without limit.
 */
const answeredRequests = new Set<string>();
const MAX_ANSWERED_TRACKED = 64;

function notify(): void {
  for (const listener of listeners) listener();
}

/** Add a backend request; duplicates (event + mount catch-up) are ignored. */
export function enqueueExternalLinkRequest(request: ExternalLinkRequest): void {
  if (answeredRequests.has(request.requestId)) return;
  if (pendingRequests.some((item) => item.requestId === request.requestId)) return;
  pendingRequests = [...pendingRequests, request];
  notify();
}

export function removeExternalLinkRequest(requestId: string): void {
  if (!pendingRequests.some((item) => item.requestId === requestId)) return;
  answeredRequests.add(requestId);
  if (answeredRequests.size > MAX_ANSWERED_TRACKED) {
    const oldest = answeredRequests.values().next().value;
    if (oldest !== undefined) answeredRequests.delete(oldest);
  }
  pendingRequests = pendingRequests.filter((item) => item.requestId !== requestId);
  notify();
}

/** Clear both queues (tests only). */
export function resetExternalLinkRequests(): void {
  pendingRequests = [];
  answeredRequests.clear();
  notify();
}

export function getExternalLinkRequests(): ExternalLinkRequest[] {
  return pendingRequests;
}

export function subscribeExternalLinkRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
