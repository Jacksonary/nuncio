/**
 * Pure action-availability resolver for one message (or a set of messages).
 *
 * Every entry point that offers a mail action — row hover buttons, the context
 * menu, the reader toolbar, the bulk bar, swipe gestures and shortcuts — asks
 * this module instead of deciding from the folder currently selected in the
 * sidebar. A message's own folder role is what matters: an archived row in a
 * global search must never offer "Archive" again just because the search was
 * started from the Inbox.
 *
 * The module is IPC- and React-free so the whole rule matrix is unit-tested.
 */
import type { FolderRole } from "@/ipc/types";
import type { OutboxDisplayState } from "./outbox";

/* ───────────────────────────── Action ids ───────────────────────────── */

export type MailActionId =
  | "archive"
  | "restore"
  | "delete"
  | "junk"
  | "read"
  | "flag"
  | "reply"
  | "replyAll"
  | "forward"
  | "editDraft"
  | "move"
  | "retry"
  | "cancel";

export const MAIL_ACTION_IDS: readonly MailActionId[] = [
  "archive",
  "restore",
  "delete",
  "junk",
  "read",
  "flag",
  "reply",
  "replyAll",
  "forward",
  "editDraft",
  "move",
  "retry",
  "cancel",
];

export interface ActionAvailability {
  /** Whether the entry point should render this action at all. */
  visible: boolean;
  /** Rendered but not actionable (empty selection, conflicting multi-select). */
  disabled: boolean;
  /** i18n key for the action label. */
  labelKey: string;
  /** Payload for toggle-like actions (`setSeen` / `setFlagged` / `markJunk`). */
  value?: boolean;
  /** Delete/junk is irreversible for every message in this set. */
  permanent?: boolean;
}

export type ActionAvailabilityMap = Record<MailActionId, ActionAvailability>;

/* ─────────────────────────── Input / defaults ────────────────────────── */

export interface MessageActionInput {
  /** The message's OWN folder role (from `summary.folderId`, never the view). */
  role: FolderRole | null;
  isDraft: boolean;
  isOutbox: boolean;
  /** Queue state for a synthetic outbox row; null for real messages. */
  outboxState?: OutboxDisplayState | null;
  seen: boolean;
  flagged: boolean;
  /** The row stands for a conversation whose members share the action. */
  isThread: boolean;
  /**
   * False when Archive cannot do anything: the account is POP3/local (the
   * backend skips archive for `is_local_only` accounts) or has no Inbox folder.
   * Defaults to true for callers that only have a message.
   */
  canArchive?: boolean;
  /** Same conditions as {@link MessageActionInput.canArchive}, for restore. */
  canRestore?: boolean;
}

/** Roles that behave like a normal mailbox (Archive/Delete/Spam are valid). */
const NORMAL_ROLES: ReadonlySet<FolderRole> = new Set<FolderRole>([
  "inbox",
  "all",
  "flagged",
  "important",
  "other",
]);

const DEFAULT_LABEL: Record<MailActionId, string> = {
  archive: "mail.action.archive",
  restore: "mail.action.moveToInbox",
  delete: "mail.action.delete",
  junk: "mail.action.markJunk",
  read: "mail.action.markRead",
  flag: "mail.action.flag",
  reply: "mail.action.reply",
  replyAll: "mail.action.replyAll",
  forward: "mail.action.forward",
  editDraft: "mail.action.editDraft",
  move: "mail.action.move",
  retry: "mail.outbox.retry",
  cancel: "mail.outbox.cancel",
};

function entry(
  visible: boolean,
  labelKey: string,
  extra: Partial<ActionAvailability> = {},
): ActionAvailability {
  return { visible, disabled: false, labelKey, ...extra };
}

/* ─────────────────────────── Per-message rules ──────────────────────── */

/**
 * Availability for a single message. Visibility follows the role matrix:
 *
 * - Inbox/All/Flagged/Important/Other: archive, delete, spam, read/flag, reply.
 * - Archive: restore, delete, spam, read/flag, reply.
 * - Sent: delete, read/flag, reply + forward (reply-all is hidden).
 * - Drafts: discard permanently; everything else is hidden, edit instead.
 * - Trash: restore + delete forever; read/flag/reply hidden.
 * - Junk: restore + delete forever + "not spam"; read/flag/reply hidden.
 * - Outbox: discard, plus retry/cancel according to the queue state.
 */
export function resolveMessageActions(input: MessageActionInput): ActionAvailabilityMap {
  const role: FolderRole | null = input.isOutbox ? "outbox" : input.role;
  const isOutbox = input.isOutbox || role === "outbox";
  // A row in Drafts is a draft even if the server flag lags behind the folder.
  const isDraft = input.isDraft || role === "drafts";
  const isTrash = role === "trash";
  const isJunk = role === "junk";
  const isArchive = role === "archive";
  const isSent = role === "sent";
  const normal = role === null || NORMAL_ROLES.has(role);
  const canArchive = input.canArchive ?? true;
  const canRestore = input.canRestore ?? true;
  const outboxState = input.outboxState ?? null;

  // Archive is meaningless where the message already lives, and the backend
  // skips it outright on POP3/local accounts.
  const archiveVisible = !isOutbox && !isDraft && normal && canArchive;
  // Restore means "move to this account's Inbox". It is the inverse of both
  // Archive and of the special folders that held mail aside.
  const restoreVisible =
    !isOutbox && !isDraft && (isArchive || isTrash || isJunk) && canRestore;

  const permanent = isDraft || isTrash || isJunk;
  const deleteLabelKey = isOutbox
    ? "mail.outbox.discard"
    : isDraft
      ? "mail.action.deleteDraft"
      : permanent
        ? "mail.action.deleteForever"
        : "mail.action.delete";

  // Spam is offered wherever mail can be filed away again: normal folders and
  // the archive. Junk itself offers the inverse, not another "mark as junk".
  const junkVisible =
    !isOutbox && !isDraft && !isSent && !isTrash && (normal || isArchive || isJunk);
  const junkValue = !isJunk;
  const junkLabelKey = isJunk ? "mail.action.notJunk" : "mail.action.markJunk";

  // Read/flag/reply make no sense on drafts, Trash, Junk or the outbox tray.
  const conversationVisible = !isOutbox && !isDraft && !isTrash && !isJunk;
  const readVisible = conversationVisible;
  const flagVisible = conversationVisible;
  const replyVisible = conversationVisible;
  // A sent message can be replied to or forwarded, but "reply all" would
  // address the people *we* sent it to.
  const replyAllVisible = replyVisible && !isSent;
  const editDraftVisible = !isOutbox && isDraft;
  const moveVisible = !isOutbox;

  return {
    archive: entry(archiveVisible, DEFAULT_LABEL.archive),
    restore: entry(restoreVisible, DEFAULT_LABEL.restore),
    delete: entry(true, deleteLabelKey, { permanent: permanent || isOutbox }),
    junk: entry(junkVisible, junkLabelKey, { value: junkValue }),
    read: entry(readVisible, input.seen ? "mail.action.markUnread" : "mail.action.markRead", {
      value: !input.seen,
    }),
    flag: entry(flagVisible, input.flagged ? "mail.action.unflag" : "mail.action.flag", {
      value: !input.flagged,
    }),
    reply: entry(replyVisible, DEFAULT_LABEL.reply),
    replyAll: entry(replyAllVisible, DEFAULT_LABEL.replyAll),
    forward: entry(replyVisible, DEFAULT_LABEL.forward),
    editDraft: entry(editDraftVisible, DEFAULT_LABEL.editDraft),
    move: entry(moveVisible, DEFAULT_LABEL.move),
    retry: entry(isOutbox && outboxState === "failed", DEFAULT_LABEL.retry),
    // The queue states are pending | sending | failed | sent. There is no
    // "queued" state; pending is what a not-yet-started item reports.
    cancel: entry(
      isOutbox && (outboxState === "pending" || outboxState === "sending"),
      DEFAULT_LABEL.cancel,
    ),
  };
}

/* ─────────────────────────── Set intersection ───────────────────────── */

/**
 * Actions that are valid for every message in a set.
 *
 * Thread members can live in different folders (Gmail labels), so an action
 * offered on a conversation row must be valid for each member. Callers pass
 * one map per message; labels and toggle values are only kept when they agree,
 * and `permanent` only survives when every message is already beyond undo.
 */
export function intersectActionAvailability(
  items: readonly ActionAvailabilityMap[],
): ActionAvailabilityMap {
  const result = {} as ActionAvailabilityMap;
  for (const id of MAIL_ACTION_IDS) {
    if (items.length === 0) {
      result[id] = entry(false, DEFAULT_LABEL[id], { disabled: true });
      continue;
    }
    const list = items.map((item) => item[id]);
    const first = list[0];
    const visible = list.every((action) => action.visible);
    const disabled = list.some((action) => action.disabled);
    const labelKey = list.every((action) => action.labelKey === first.labelKey)
      ? first.labelKey
      : DEFAULT_LABEL[id];
    const values = list.map((action) => action.value);
    const value = values.every((candidate) => candidate === values[0])
      ? values[0]
      : undefined;
    const permanent = list.every((action) => action.permanent === true);
    result[id] = { visible, disabled, labelKey, value, permanent };
  }
  return result;
}

/* ───────────────────────────── Bulk rules ──────────────────────────── */

export interface BulkActionAvailability {
  archive: ActionAvailability;
  restore: ActionAvailability;
  delete: ActionAvailability;
  /** Mark-as-read; disabled when every selected message is already read. */
  markRead: ActionAvailability;
  /** Mark-as-unread; disabled when no selected message is read. */
  markUnread: ActionAvailability;
  flag: ActionAvailability;
  junk: ActionAvailability;
  move: ActionAvailability;
}

/**
 * Availability for the bulk bar. Destructive actions appear only when every
 * target supports them (all-archivable, all-restorable). Read/unread buttons
 * stay visible but disable when the whole selection already has that state, so
 * the bar never silently disappears.
 */
export function resolveBulkActions(
  inputs: readonly MessageActionInput[],
): BulkActionAvailability {
  if (inputs.length === 0) {
    // Nothing is selected: every button is rendered but inert.
    return {
      archive: entry(true, DEFAULT_LABEL.archive, { disabled: true }),
      restore: entry(false, DEFAULT_LABEL.restore, { disabled: true }),
      delete: entry(true, DEFAULT_LABEL.delete, { disabled: true }),
      markRead: entry(true, "mail.action.markRead", { disabled: true, value: true }),
      markUnread: entry(true, "mail.action.markUnread", { disabled: true, value: false }),
      flag: entry(true, DEFAULT_LABEL.flag, { disabled: true, value: true }),
      junk: entry(false, DEFAULT_LABEL.junk, { disabled: true }),
      move: entry(true, DEFAULT_LABEL.move, { disabled: true }),
    };
  }

  const maps = inputs.map(resolveMessageActions);
  const all = intersectActionAvailability(maps);
  const everySeen = inputs.every((input) => input.seen);
  const everyUnread = inputs.every((input) => !input.seen);
  const everyFlagged = inputs.every((input) => input.flagged);
  const everyDraft = inputs.every(
    (input) => input.isDraft || (!input.isOutbox && input.role === "drafts"),
  );
  const everyJunk = inputs.every((input) => !input.isOutbox && input.role === "junk");
  const everyPermanent = inputs.every(
    (input) =>
      input.isDraft ||
      input.isOutbox ||
      input.role === "drafts" ||
      input.role === "trash" ||
      input.role === "junk",
  );
  const readVisible = all.read.visible;
  // A mixed spam/not-spam selection has no single "mark junk" meaning.
  const junkVisible = all.junk.visible && all.junk.value !== undefined;
  const moveVisible = all.move.visible;

  return {
    archive: { ...all.archive, disabled: !all.archive.visible },
    restore: { ...all.restore, disabled: !all.restore.visible },
    delete: {
      visible: all.delete.visible,
      disabled: !all.delete.visible,
      labelKey: everyDraft
        ? "mail.action.deleteDraft"
        : everyPermanent
          ? "mail.action.deleteForever"
          : "mail.action.delete",
      permanent: everyPermanent,
    },
    markRead: {
      visible: readVisible,
      disabled: !readVisible || everySeen,
      labelKey: "mail.action.markRead",
      value: true,
    },
    markUnread: {
      visible: readVisible,
      disabled: !readVisible || everyUnread,
      labelKey: "mail.action.markUnread",
      value: false,
    },
    flag: {
      visible: all.flag.visible,
      disabled: !all.flag.visible,
      labelKey: everyFlagged ? "mail.action.unflag" : "mail.action.flag",
      value: !everyFlagged,
    },
    junk: {
      visible: junkVisible,
      disabled: !junkVisible,
      labelKey: everyJunk ? "mail.action.notJunk" : DEFAULT_LABEL.junk,
      value: all.junk.value,
    },
    move: { ...all.move, disabled: !moveVisible },
  };
}

/* ───────────────────────────── Move menu ───────────────────────────── */

export interface MoveTargetCandidate {
  accountId: string;
  folderId: string;
  isSelectable: boolean;
}

/**
 * Folders a Move menu may offer for these messages: same account, selectable
 * only, and never the folder every target already sits in. A multi-account
 * selection has no single destination, so it gets no choices.
 *
 * Returns the original entries (in their original order) so callers can keep
 * their own label/icon data.
 */
export function filterMoveTargets<T extends MoveTargetCandidate>(
  choices: readonly T[],
  messages: readonly { accountId: string; folderId: string }[],
): T[] {
  if (messages.length === 0) return [];
  const accounts = new Set(messages.map((message) => message.accountId));
  if (accounts.size !== 1) return [];
  const accountId = accounts.values().next().value as string;
  const currentFolders = new Set(messages.map((message) => message.folderId));
  // With several targets, a folder that is current for only one of them is
  // still a valid destination for the others.
  const sharedCurrent = currentFolders.size === 1 ? currentFolders : null;
  return choices.filter(
    (choice) =>
      choice.accountId === accountId &&
      choice.isSelectable &&
      !(sharedCurrent?.has(choice.folderId) ?? false),
  );
}

/* ─────────────────────────────── Swipe ─────────────────────────────── */

export type SwipeActionKind = "archive" | "restore" | "delete";

export interface SwipeActionAvailability {
  kind: SwipeActionKind;
  labelKey: string;
  /** Destination tone for the revealed layer. */
  tone: "accent" | "danger";
}

export interface SwipeAvailability {
  /** Revealed when the content is swiped right. */
  right: SwipeActionAvailability | null;
  /** Revealed when the content is swiped left. */
  left: SwipeActionAvailability | null;
}

const ARCHIVE_SWIPE: SwipeActionAvailability = {
  kind: "archive",
  labelKey: "mail.action.archive",
  tone: "accent",
};
const RESTORE_SWIPE: SwipeActionAvailability = {
  kind: "restore",
  labelKey: "mail.action.moveToInbox",
  tone: "accent",
};

/**
 * Swipe actions for one row. Irreversible deletes are never on a swipe for
 * Trash/Junk (restore is put on the right, the left stays inert), and Drafts /
 * the outbox only discard.
 */
export function resolveSwipeActions(input: Pick<
  MessageActionInput,
  "role" | "isDraft" | "isOutbox" | "canArchive" | "canRestore"
>): SwipeAvailability {
  const role: FolderRole | null = input.isOutbox ? "outbox" : input.role;
  const canArchive = input.canArchive ?? true;
  const canRestore = input.canRestore ?? true;

  if (input.isOutbox || role === "outbox") {
    return {
      left: { kind: "delete", labelKey: "mail.outbox.discard", tone: "danger" },
      right: null,
    };
  }
  if (input.isDraft || role === "drafts") {
    return {
      left: { kind: "delete", labelKey: "mail.action.deleteDraft", tone: "danger" },
      right: null,
    };
  }
  if (role === "trash" || role === "junk") {
    return {
      right: canRestore ? RESTORE_SWIPE : null,
      left: null,
    };
  }
  if (role === "sent") {
    return {
      left: { kind: "delete", labelKey: "mail.action.delete", tone: "danger" },
      right: null,
    };
  }
  if (role === "archive") {
    return {
      right: canRestore ? RESTORE_SWIPE : null,
      left: { kind: "delete", labelKey: "mail.action.delete", tone: "danger" },
    };
  }
  return {
    right: canArchive ? ARCHIVE_SWIPE : null,
    left: { kind: "delete", labelKey: "mail.action.delete", tone: "danger" },
  };
}
