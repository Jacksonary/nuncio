/**
 * Pure helpers for the mail module: date grouping, multi-selection and
 * folder-tree shape. Kept free of React and IPC so they are unit-testable.
 */
import type {
  Folder,
  FolderRole,
  MailFilter,
  MessageSummary,
  SearchCoverage,
} from "@/ipc/types";
import { addDays, isSameDay, isThisWeek, startOfWeek } from "@/lib/format";

/* ───────────────────────────── Date groups ───────────────────────────── */

export type DateGroupKey =
  | "today"
  | "yesterday"
  | "thisWeek"
  | "lastWeek"
  | "thisMonth"
  | "earlier";

export const DATE_GROUP_ORDER: DateGroupKey[] = [
  "today",
  "yesterday",
  "thisWeek",
  "lastWeek",
  "thisMonth",
  "earlier",
];

/** Bucket a message date into the Windows Mail style date groups. */
export function dateGroupKey(
  value: string | Date,
  now: Date,
  weekStartsOn = 1,
): DateGroupKey {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "earlier";
  if (isSameDay(date, now)) return "today";
  if (isSameDay(date, addDays(now, -1))) return "yesterday";
  if (isThisWeek(date, now, weekStartsOn)) return "thisWeek";
  const lastWeekStart = addDays(startOfWeek(now, weekStartsOn), -7);
  const lastWeekEnd = addDays(lastWeekStart, 7);
  if (date >= lastWeekStart && date < lastWeekEnd) return "lastWeek";
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth()
  ) {
    return "thisMonth";
  }
  return "earlier";
}

export type MessageRow =
  | {
      kind: "header";
      key: string;
      group: DateGroupKey;
      count: number;
    }
  | { kind: "message"; key: string; summary: MessageSummary };

/**
 * Flatten a newest-first message array into header + message rows for the
 * virtualized list. A group header is emitted whenever the bucket changes.
 */
export function buildMessageRows(
  items: MessageSummary[],
  now: Date,
  weekStartsOn = 1,
): MessageRow[] {
  const rows: MessageRow[] = [];
  let current: DateGroupKey | null = null;
  let headerIndex = -1;
  for (const summary of items) {
    const group = dateGroupKey(summary.date, now, weekStartsOn);
    if (group !== current) {
      current = group;
      rows.push({ kind: "header", key: `header-${group}`, group, count: 0 });
      headerIndex = rows.length - 1;
    }
    const header = rows[headerIndex];
    if (header.kind === "header") header.count += 1;
    rows.push({ kind: "message", key: `message-${summary.id}`, summary });
  }
  return rows;
}

/** Ordered top-level message ids (headers removed), in list order. */
export function messageIds(rows: MessageRow[]): string[] {
  return rows
    .filter((row): row is Extract<MessageRow, { kind: "message" }> => row.kind === "message")
    .map((row) => row.summary.id);
}

/* ─────────────────────── Unread list encoding ───────────────────────── */

/** The message fields that decide whether a row reads as unread. */
export type UnreadSummary = Pick<
  MessageSummary,
  "threadCount" | "threadUnread" | "seen" | "isDraft"
>;

export interface UnreadIndicatorState {
  /** The list encodes unread at all: reserve the indicator slot, apply bold. */
  enabled: boolean;
  /** This row reads as unread (bold sender/subject, accent date). */
  unread: boolean;
  /** Draw the accent dot whenever the row reads as unread. */
  dot: boolean;
}

/**
 * Drafts and the outbox tray have no read state to speak of. Every other role
 * — including junk, trash, sent and a cross-account search — marks unread
 * rows with a dot when the message itself is unread.
 */
export function listShowsUnread(role: FolderRole | null): boolean {
  return role !== "drafts" && role !== "outbox";
}

/**
 * Thread-aware unread state for one list row. A thread row follows its unread
 * count; a single message follows its own \Seen flag. Drafts and outbox rows
 * never count as unread.
 */
export function rowIsUnread(summary: UnreadSummary, isOutbox = false): boolean {
  if (isOutbox || summary.isDraft) return false;
  if (summary.threadCount > 1) return summary.threadUnread > 0;
  return !summary.seen;
}

/**
 * Combined row descriptor used by the list: whether unread encoding applies
 * to this view, whether the row is unread, and whether to paint the dot.
 * Every unread row gets the dot — an unread-only filter is no exception.
 */
export function unreadIndicator(input: {
  role: FolderRole | null;
  summary: UnreadSummary;
  isOutbox?: boolean;
}): UnreadIndicatorState {
  const enabled = listShowsUnread(input.role);
  const unread = enabled && rowIsUnread(input.summary, input.isOutbox ?? false);
  return { enabled, unread, dot: unread };
}

/* ─────────────────────────── Multi-selection ─────────────────────────── */

export interface SelectionState {
  ids: string[];
  anchor: string | null;
}

export const EMPTY_SELECTION: SelectionState = { ids: [], anchor: null };

export type SelectionAction =
  | { type: "replace"; ids: string[] }
  | { type: "toggle"; id: string }
  | { type: "range"; id: string; ordered: string[] }
  | { type: "remove"; ids: string[] }
  | { type: "clear" };

function unique(ids: string[]): string[] {
  return Array.from(new Set(ids));
}

/** Reducer backing Ctrl/Shift click and the selection-mode checkboxes. */
export function selectionReducer(
  state: SelectionState,
  action: SelectionAction,
): SelectionState {
  switch (action.type) {
    case "replace": {
      const ids = unique(action.ids);
      return { ids, anchor: ids.length > 0 ? ids[ids.length - 1] : null };
    }
    case "toggle": {
      if (state.ids.includes(action.id)) {
        return {
          ids: state.ids.filter((id) => id !== action.id),
          anchor: state.anchor === action.id ? null : state.anchor,
        };
      }
      return { ids: [...state.ids, action.id], anchor: action.id };
    }
    case "range": {
      const anchorIndex = state.anchor ? action.ordered.indexOf(state.anchor) : -1;
      const targetIndex = action.ordered.indexOf(action.id);
      if (targetIndex < 0) return state;
      if (anchorIndex < 0) return { ids: [action.id], anchor: action.id };
      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);
      return { ids: action.ordered.slice(start, end + 1), anchor: state.anchor };
    }
    case "remove": {
      const removed = new Set(action.ids);
      return {
        ids: state.ids.filter((id) => !removed.has(id)),
        anchor: state.anchor && removed.has(state.anchor) ? null : state.anchor,
      };
    }
    case "clear":
      return EMPTY_SELECTION;
    default:
      return state;
  }
}

/** Ids to act on: the explicit multi-selection, else the open message. */
export function actionTargets(
  selection: SelectionState,
  activeId: string | null,
): string[] {
  if (selection.ids.length > 0) return selection.ids;
  return activeId ? [activeId] : [];
}

/**
 * Keep only ids that are still in the current result set.
 *
 * The selection lives in component state while the list underneath can change
 * (folder switch, refetch, filter). An action must never be able to reach a
 * message the user can no longer see, so the action path intersects with the
 * rows actually on screen before calling the backend.
 */
export function constrainToResultSet(
  ids: readonly string[],
  available: readonly string[],
): string[] {
  const present = new Set(available);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (!present.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/**
 * Pick the message that should be open after `removed` leaves `ordered`.
 *
 * Positions are taken from the removed rows themselves, never from the open
 * message: removing a row that is not the open one (hover button, context
 * menu, multi-select) must not change what is open, and a removed open message
 * is replaced by the nearest survivor below the lowest removed row, else above
 * the highest one. Nothing open stays nothing open.
 */
export function nextAfterRemoval(
  ordered: string[],
  removed: Set<string>,
  current: string | null,
): string | null {
  if (!current) return null;
  if (!removed.has(current)) return ordered.includes(current) ? current : null;
  const lowest = ordered.findIndex((id) => removed.has(id));
  for (let index = lowest + 1; index < ordered.length; index += 1) {
    const id = ordered[index];
    if (id && !removed.has(id)) return id;
  }
  // Nothing survives below the lowest removed row, so every row from there
  // down is removed too: the nearest survivor above is the one before it.
  for (let index = lowest - 1; index >= 0; index -= 1) {
    const id = ordered[index];
    if (id && !removed.has(id)) return id;
  }
  return null;
}

/**
 * Row to reveal once "load older" has appended rows below a list that was
 * `previousCount` rows long; null while nothing was appended. Older rows sort
 * after every existing one, so the first appended row sits at `previousCount`.
 */
export function firstAppendedRowIndex(previousCount: number, nextCount: number): number | null {
  return previousCount > 0 && nextCount > previousCount ? previousCount : null;
}

/* ───────────────────────────── Empty states ──────────────────────────── */

export interface EmptyStateCopy {
  titleKey: string;
  descriptionKey: string;
  /** Show the "clear filter" action; only a filtered view has one to clear. */
  clearFilter: boolean;
}

const FILTER_EMPTY_TITLE: Record<MailFilter, string> = {
  all: "mail.list.emptyFolder",
  unread: "mail.list.emptyUnread",
  flagged: "mail.list.emptyFlagged",
  attachments: "mail.list.emptyAttachments",
  mentionsMe: "mail.list.emptyMentions",
};

/**
 * A mailbox is empty for a different reason depending on its role: telling the
 * user to wait for new mail makes no sense in Drafts, Sent or the Outbox.
 */
const ROLE_EMPTY_HINT: Partial<Record<FolderRole, string>> = {
  drafts: "mail.list.emptyHintDrafts",
  sent: "mail.list.emptyHintSent",
  outbox: "mail.list.emptyHintOutbox",
  trash: "mail.list.emptyHintTrash",
  junk: "mail.list.emptyHintJunk",
  archive: "mail.list.emptyHintArchive",
};

/**
 * Pick the copy for the list's empty state. Search and filter matches are a
 * different situation from an empty mailbox, so they get their own wording
 * (and a way out) before the folder role decides the explanation.
 */
export function emptyStateCopy(input: {
  searching: boolean;
  filter: MailFilter;
  role: FolderRole | null;
}): EmptyStateCopy {
  if (input.searching) {
    return {
      titleKey: "mail.list.emptySearchTitle",
      descriptionKey: "mail.list.emptySearchHint",
      clearFilter: false,
    };
  }
  if (input.filter !== "all") {
    return {
      titleKey: FILTER_EMPTY_TITLE[input.filter],
      descriptionKey: "mail.list.emptyFilterHint",
      clearFilter: true,
    };
  }
  return {
    titleKey: "mail.list.emptyFolder",
    descriptionKey:
      (input.role ? ROLE_EMPTY_HINT[input.role] : undefined) ?? "mail.list.emptyHint",
    clearFilter: false,
  };
}

/* ───────────────────────────── Folder tree ───────────────────────────── */

export const ROLE_ORDER: Record<FolderRole, number> = {
  inbox: 0,
  drafts: 1,
  sent: 2,
  archive: 3,
  junk: 4,
  trash: 5,
  outbox: 6,
  flagged: 7,
  important: 8,
  all: 9,
  other: 10,
};

export interface FolderNode {
  folder: Folder;
  children: FolderNode[];
}

function compareFolders(a: Folder, b: Folder): number {
  const favoriteDelta = Number(b.isFavorite) - Number(a.isFavorite);
  if (favoriteDelta !== 0 && a.role === "other" && b.role === "other") {
    return favoriteDelta;
  }
  const roleDelta = (ROLE_ORDER[a.role] ?? 99) - (ROLE_ORDER[b.role] ?? 99);
  if (roleDelta !== 0) return roleDelta;
  const favorite = Number(b.isFavorite) - Number(a.isFavorite);
  if (favorite !== 0) return favorite;
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.name.localeCompare(b.name);
}

export function buildFolderTree(folders: Folder[]): FolderNode[] {
  const nodes = new Map<string, FolderNode>();
  for (const folder of folders) {
    nodes.set(folder.id, { folder, children: [] });
  }
  const roots: FolderNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.folder.parentId ? nodes.get(node.folder.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const sortLevel = (level: FolderNode[]) => {
    level.sort((a, b) => compareFolders(a.folder, b.folder));
    for (const node of level) sortLevel(node.children);
  };
  sortLevel(roots);
  return roots;
}

/** True when `candidateId` is `folderId` or one of its descendants. */
export function isSameOrDescendant(
  folders: Folder[],
  folderId: string,
  candidateId: string,
): boolean {
  if (folderId === candidateId) return true;
  let cursor = folders.find((folder) => folder.id === candidateId);
  const seen = new Set<string>();
  while (cursor && cursor.parentId && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    if (cursor.parentId === folderId) return true;
    cursor = folders.find((folder) => folder.id === cursor?.parentId);
  }
  return false;
}

/**
 * Folders shown before "More" is expanded: the inbox, the drafts folder and
 * the user's favourites. Everything else (sent, archive, junk, trash, custom
 * folders) lives in the collapsed "More" section, except a non-empty outbox
 * which `splitAccountFolders` promotes back to the top.
 */
export function isPrimaryFolder(folder: Folder): boolean {
  if (folder.isFavorite) return true;
  return folder.role === "inbox" || folder.role === "drafts";
}

/** Names Gmail gives the container holding its system folders. */
const SYSTEM_CONTAINERS = ["[gmail]", "[google mail]"];

/**
 * A `[Gmail]`-style grouping node rather than a mailbox the user opens.
 *
 * Non-selectable containers are always grouping nodes. Some servers report the
 * container as selectable even though it only holds the system folders, so a
 * container whose children carry a real role is hoisted too. A plain user
 * folder that happens to be called `[Gmail]` and holds only user folders is
 * left alone.
 */
function isSystemContainer(node: FolderNode): boolean {
  const name = node.folder.name.trim().toLowerCase();
  const path = node.folder.remotePath.trim().toLowerCase();
  const known = SYSTEM_CONTAINERS.includes(name) || SYSTEM_CONTAINERS.includes(path);
  if (!known) return false;
  if (!node.folder.isSelectable) return true;
  return node.children.some((child) => child.folder.role !== "other");
}

/**
 * Gmail nests its system folders (Drafts, Sent, Trash, …) under a selectable
 * `[Gmail]` container. Hoisting them to the account root keeps every account's
 * sidebar looking the same and stops the container from being rendered twice.
 *
 * Other providers' containers (Proton Bridge's `Folders`/`Labels`) are left in
 * place: they group user folders rather than system folders, and flattening
 * them would merge two namespaces that can legitimately hold the same names.
 *
 * A child whose name would collide with a folder already at the root stays
 * inside the container, so the sidebar never shows two identical sibling rows
 * the user cannot tell apart.
 */
export function hoistSystemFolders(tree: FolderNode[]): FolderNode[] {
  const result: FolderNode[] = [];
  const taken = new Set<string>();
  const key = (node: FolderNode) => node.folder.name.trim().toLowerCase();

  const plain: FolderNode[] = [];
  const containers: FolderNode[] = [];
  for (const node of tree) {
    const rebuilt = { folder: node.folder, children: hoistSystemFolders(node.children) };
    if (isSystemContainer(node)) containers.push(rebuilt);
    else plain.push(rebuilt);
  }

  for (const node of plain) {
    taken.add(key(node));
    result.push(node);
  }

  for (const container of containers) {
    const kept: FolderNode[] = [];
    for (const child of container.children) {
      if (taken.has(key(child))) {
        kept.push(child);
      } else {
        taken.add(key(child));
        result.push(child);
      }
    }
    // Only the names that collided stay behind, and they keep their parent so
    // the row reads as `[Gmail] › Receipts` rather than a bare duplicate.
    if (kept.length > 0 && !taken.has(key(container))) {
      taken.add(key(container));
      result.push({ folder: container.folder, children: kept });
    }
  }

  // Hoisted nodes arrive after their former siblings, so re-sort the level to
  // keep Inbox → system folders → user folders order.
  result.sort((a, b) => compareFolders(a.folder, b.folder));
  return result;
}

/**
 * Keep only the first folder per role. Gmail exposes both a root `Sent` and
 * `[Gmail]/Sent Mail`, and Chinese providers ship extra spam-ish folders that
 * map to the same role; showing both produces duplicated rows.
 *
 * A dropped duplicate is not allowed to take its children with it: the
 * children are spliced in at the duplicate's position so user folders nested
 * under a colliding system folder stay reachable.
 *
 * `all`, `flagged` and `important` are label-like roles that users also give
 * their own folders ("All", "Starred", "Important"). Dropping such a folder
 * would hide mail, so the loser is demoted to a plain folder instead and shown
 * under "More"; only the core mail roles are collapsed to a single row.
 */
const COLLAPSIBLE_ROLES = new Set<string>(["inbox", "sent", "drafts", "trash", "junk", "archive"]);

export function dedupeRoleFolders(tree: FolderNode[]): FolderNode[] {
  const seen = new Set<string>();
  const walk = (nodes: FolderNode[]): FolderNode[] => {
    const kept: FolderNode[] = [];
    for (const node of nodes) {
      const role = node.folder.role;
      if (role === "other") {
        kept.push({ folder: node.folder, children: walk(node.children) });
        continue;
      }
      if (seen.has(role)) {
        if (COLLAPSIBLE_ROLES.has(role)) {
          kept.push(...walk(node.children));
        } else {
          kept.push({
            folder: { ...node.folder, role: "other" },
            children: walk(node.children),
          });
        }
        continue;
      }
      seen.add(role);
      kept.push({ folder: node.folder, children: walk(node.children) });
    }
    return kept;
  };
  return walk(tree);
}

/** Apply the display normalisation used by the sidebar. */
export function displayFolderTree(tree: FolderNode[]): FolderNode[] {
  return dedupeRoleFolders(hoistSystemFolders(tree));
}

/**
 * Tree of the folders shown at the top of an account section: the inbox, the
 * drafts folder and favourites. Children of a primary folder are included so
 * nested custom folders remain reachable.
 */
export function primaryNodes(tree: FolderNode[]): FolderNode[] {
  const keep = (node: FolderNode): FolderNode | null => {
    const primary = isPrimaryFolder(node.folder);
    // Inside a primary folder every child is reachable (e.g. `Sent Items/2026`),
    // not just children that happen to carry a role of their own.
    const children = node.children
      .map((child) => (primary ? child : keep(child)))
      .filter((child): child is FolderNode => child !== null);
    if (primary || children.length > 0) {
      return { folder: node.folder, children };
    }
    return null;
  };
  return tree.map(keep).filter((node): node is FolderNode => node !== null);
}

/**
 * Remaining folders after the primary section has been taken out.
 *
 * A container can be primary while only some of its children are (favouriting
 * `Projects/Alpha` renders `Projects` in the primary tree with `Alpha` alone).
 * The siblings that were left out must still appear under "More", attached to
 * the same parent, or they would be unreachable.
 */
export function secondaryNodes(tree: FolderNode[], primary: FolderNode[] = []): FolderNode[] {
  // Anything already rendered in the primary section (including the container
  // that holds it) must not appear again under "More".
  const shown = new Set<string>();
  const collect = (nodes: FolderNode[]) => {
    for (const node of nodes) {
      shown.add(node.folder.id);
      collect(node.children);
    }
  };
  collect(primary);

  const prune = (nodes: FolderNode[]): FolderNode[] => {
    const result: FolderNode[] = [];
    for (const node of nodes) {
      const children = prune(node.children);
      if (shown.has(node.folder.id)) {
        result.push(...children);
      } else {
        result.push({ folder: node.folder, children });
      }
    }
    return result;
  };
  return prune(tree);
}

/** Sum of `unreadCount` over these nodes and every descendant. */
export function aggregateUnread(nodes: FolderNode[]): number {
  let total = 0;
  for (const node of nodes) {
    total += node.folder.unreadCount;
    total += aggregateUnread(node.children);
  }
  return total;
}

export interface AccountFolderSections {
  /** Rows rendered directly under the account header. */
  primary: FolderNode[];
  /** Rows folded behind the "More" row. */
  secondary: FolderNode[];
}

/**
 * An outbox only earns a permanent row while something is queued in it.
 * `totalCount` is the queued-message count; when it drops to 0 the row joins
 * the rest of the folded section.
 */
function isQueuedOutbox(node: FolderNode): boolean {
  return node.folder.role === "outbox" && node.folder.totalCount > 0;
}

/**
 * Split an account's tree into the rows shown at the top and the rows folded
 * behind "More".
 *
 * A non-empty outbox is promoted to the end of the primary section: it only
 * exists while a send is pending, and burying it behind "More" would hide
 * exactly the folder the user needs at that moment.
 */
export function splitAccountFolders(tree: FolderNode[]): AccountFolderSections {
  const primary = primaryNodes(tree);
  const secondary = secondaryNodes(tree, primary);
  const promoted: FolderNode[] = [];
  const folded: FolderNode[] = [];
  for (const node of secondary) {
    if (isQueuedOutbox(node)) promoted.push(node);
    else folded.push(node);
  }
  if (promoted.length === 0) return { primary, secondary };
  return { primary: [...primary, ...promoted], secondary: folded };
}

/** Flatten a tree depth-first, used for move-to-folder menus. */
export function flattenFolderTree(
  tree: FolderNode[],
  depth = 0,
): Array<{ folder: Folder; depth: number }> {
  const result: Array<{ folder: Folder; depth: number }> = [];
  for (const node of tree) {
    result.push({ folder: node.folder, depth });
    result.push(...flattenFolderTree(node.children, depth + 1));
  }
  return result;
}

/* ──────────────────────────── Unified scopes ──────────────────────────── */

export const UNIFIED_PREFIX = "unified:";

export function unifiedFolderId(role: FolderRole): string {
  return `${UNIFIED_PREFIX}${role}`;
}

export function parseUnifiedFolderId(value: string | null): FolderRole | null {
  if (!value || !value.startsWith(UNIFIED_PREFIX)) return null;
  const role = value.slice(UNIFIED_PREFIX.length) as FolderRole;
  return Object.prototype.hasOwnProperty.call(ROLE_ORDER, role) ? role : null;
}

/* ───────────────────────────── Swipe actions ──────────────────────────── */

/* ───────────────────────────── Misc helpers ───────────────────────────── */

export function safeFilename(subject: string, fallback: string): string {
  const cleaned = (subject || fallback)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

export function isDraftSummary(summary: Pick<MessageSummary, "folderId" | "isDraft">): boolean {
  return summary.isDraft;
}

/* ───────────────────────────── Search coverage ────────────────────────── */

export interface CoverageNotice {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * The one quiet line shown above search results. It states how the results
 * were produced so an empty or short list is never read as "nothing matches"
 * when only part of the mailbox was looked at.
 */
export function searchCoverageNotice(
  coverage: SearchCoverage | null | undefined,
): CoverageNotice | null {
  if (!coverage) return null;
  switch (coverage.kind) {
    case "localOnly":
      return { key: "mail.search.coverage.localOnly" };
    case "server":
      return { key: "mail.search.coverage.server" };
    case "scanned":
      return {
        key:
          coverage.scanned < coverage.total
            ? "mail.search.coverage.scannedPartial"
            : "mail.search.coverage.scanned",
        params: { scanned: coverage.scanned, total: coverage.total },
      };
    case "serverUnavailable":
      return {
        key: "mail.search.coverage.unavailable",
        params: { message: coverage.message },
      };
  }
}
