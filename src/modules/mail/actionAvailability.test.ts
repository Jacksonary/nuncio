import { describe, expect, it } from "vitest";
import {
  filterMoveTargets,
  intersectActionAvailability,
  resolveBulkActions,
  resolveMessageActions,
  resolveSwipeActions,
  type MessageActionInput,
} from "./actionAvailability";

function input(overrides: Partial<MessageActionInput> = {}): MessageActionInput {
  return {
    role: "inbox",
    isDraft: false,
    isOutbox: false,
    outboxState: null,
    seen: false,
    flagged: false,
    isThread: false,
    canArchive: true,
    canRestore: true,
    ...overrides,
  };
}

describe("resolveMessageActions — role matrix", () => {
  it("inbox/all/flagged/important/other: archive, spam, read/flag and reply", () => {
    for (const role of ["inbox", "all", "flagged", "important", "other"] as const) {
      const actions = resolveMessageActions(input({ role }));
      expect(actions.archive.visible, role).toBe(true);
      expect(actions.restore.visible, role).toBe(false);
      expect(actions.delete.visible, role).toBe(true);
      expect(actions.delete.labelKey, role).toBe("mail.action.delete");
      expect(actions.delete.permanent, role).toBe(false);
      expect(actions.junk.visible, role).toBe(true);
      expect(actions.junk.labelKey, role).toBe("mail.action.markJunk");
      expect(actions.junk.value, role).toBe(true);
      expect(actions.read.visible, role).toBe(true);
      expect(actions.flag.visible, role).toBe(true);
      expect(actions.reply.visible, role).toBe(true);
      expect(actions.replyAll.visible, role).toBe(true);
      expect(actions.forward.visible, role).toBe(true);
      expect(actions.editDraft.visible, role).toBe(false);
    }
  });

  it("archive folder: restore instead of archive, spam still offered", () => {
    const actions = resolveMessageActions(input({ role: "archive" }));
    expect(actions.archive.visible).toBe(false);
    expect(actions.restore.visible).toBe(true);
    expect(actions.restore.labelKey).toBe("mail.action.moveToInbox");
    expect(actions.delete.visible).toBe(true);
    expect(actions.junk.visible).toBe(true);
    expect(actions.read.visible).toBe(true);
    expect(actions.flag.visible).toBe(true);
    expect(actions.reply.visible).toBe(true);
  });

  it("sent: delete and reply/forward, but no reply-all and no spam", () => {
    const actions = resolveMessageActions(input({ role: "sent" }));
    expect(actions.archive.visible).toBe(false);
    expect(actions.restore.visible).toBe(false);
    expect(actions.delete.visible).toBe(true);
    expect(actions.junk.visible).toBe(false);
    expect(actions.read.visible).toBe(true);
    expect(actions.flag.visible).toBe(true);
    expect(actions.reply.visible).toBe(true);
    expect(actions.replyAll.visible).toBe(false);
    expect(actions.forward.visible).toBe(true);
  });

  it("drafts: discard permanently and edit, nothing else", () => {
    for (const isDraft of [true, false]) {
      // A row in Drafts is a draft even if the server flag lags behind.
      const actions = resolveMessageActions(input({ role: "drafts", isDraft }));
      expect(actions.archive.visible).toBe(false);
      expect(actions.restore.visible).toBe(false);
      expect(actions.delete.visible).toBe(true);
      expect(actions.delete.labelKey).toBe("mail.action.deleteDraft");
      expect(actions.delete.permanent).toBe(true);
      expect(actions.junk.visible).toBe(false);
      expect(actions.read.visible).toBe(false);
      expect(actions.flag.visible).toBe(false);
      expect(actions.reply.visible).toBe(false);
      expect(actions.replyAll.visible).toBe(false);
      expect(actions.forward.visible).toBe(false);
      expect(actions.editDraft.visible).toBe(true);
      expect(actions.editDraft.labelKey).toBe("mail.action.editDraft");
    }
  });

  it("trash: restore and delete forever, no read/flag/reply", () => {
    const actions = resolveMessageActions(input({ role: "trash" }));
    expect(actions.archive.visible).toBe(false);
    expect(actions.restore.visible).toBe(true);
    expect(actions.delete.labelKey).toBe("mail.action.deleteForever");
    expect(actions.delete.permanent).toBe(true);
    expect(actions.junk.visible).toBe(false);
    expect(actions.read.visible).toBe(false);
    expect(actions.flag.visible).toBe(false);
    expect(actions.reply.visible).toBe(false);
    expect(actions.replyAll.visible).toBe(false);
    expect(actions.forward.visible).toBe(false);
  });

  it("junk: restore, delete forever and 'not junk' with value false", () => {
    const actions = resolveMessageActions(input({ role: "junk" }));
    expect(actions.restore.visible).toBe(true);
    expect(actions.delete.labelKey).toBe("mail.action.deleteForever");
    expect(actions.delete.permanent).toBe(true);
    expect(actions.junk.visible).toBe(true);
    expect(actions.junk.labelKey).toBe("mail.action.notJunk");
    expect(actions.junk.value).toBe(false);
    expect(actions.read.visible).toBe(false);
    expect(actions.flag.visible).toBe(false);
    expect(actions.reply.visible).toBe(false);
  });

  it("outbox: discard only, with retry/cancel following the queue state", () => {
    const failed = resolveMessageActions(
      input({ role: null, isOutbox: true, outboxState: "failed" }),
    );
    expect(failed.delete.labelKey).toBe("mail.outbox.discard");
    expect(failed.delete.permanent).toBe(true);
    expect(failed.retry.visible).toBe(true);
    expect(failed.cancel.visible).toBe(false);
    expect(failed.archive.visible).toBe(false);
    expect(failed.restore.visible).toBe(false);
    expect(failed.read.visible).toBe(false);
    expect(failed.flag.visible).toBe(false);
    expect(failed.reply.visible).toBe(false);

    for (const state of ["pending", "sending"] as const) {
      const actions = resolveMessageActions(
        input({ role: null, isOutbox: true, outboxState: state }),
      );
      expect(actions.cancel.visible, state).toBe(true);
      expect(actions.retry.visible, state).toBe(false);
    }

    const sent = resolveMessageActions(
      input({ role: null, isOutbox: true, outboxState: "sent" }),
    );
    expect(sent.retry.visible).toBe(false);
    expect(sent.cancel.visible).toBe(false);
    expect(sent.delete.visible).toBe(true);
  });

  it("search rows decide from each message's own role", () => {
    const inbox = resolveMessageActions(input({ role: "inbox" }));
    const archived = resolveMessageActions(input({ role: "archive" }));
    const trash = resolveMessageActions(input({ role: "trash" }));

    expect(inbox.archive.visible).toBe(true);
    expect(archived.archive.visible).toBe(false);
    expect(archived.restore.visible).toBe(true);
    expect(trash.delete.labelKey).toBe("mail.action.deleteForever");
    expect(trash.read.visible).toBe(false);
  });

  it("POP3/local canArchive/canRestore hide archive and restore", () => {
    const normal = resolveMessageActions(input({ canArchive: false, canRestore: false }));
    expect(normal.archive.visible).toBe(false);
    expect(normal.restore.visible).toBe(false);
    // Delete and spam still work locally.
    expect(normal.delete.visible).toBe(true);
    expect(normal.junk.visible).toBe(true);

    const archived = resolveMessageActions(
      input({ role: "archive", canArchive: false, canRestore: false }),
    );
    expect(archived.archive.visible).toBe(false);
    expect(archived.restore.visible).toBe(false);
  });
});

describe("intersectActionAvailability", () => {
  it("keeps an action only when every message supports it", () => {
    const combined = intersectActionAvailability([
      resolveMessageActions(input({ role: "inbox" })),
      resolveMessageActions(input({ role: "archive" })),
    ]);
    // One message already lives in Archive, so "Archive" is not offered.
    expect(combined.archive.visible).toBe(false);
    // One message is a normal inbox row, so "Restore" is not offered either.
    expect(combined.restore.visible).toBe(false);
    expect(combined.delete.visible).toBe(true);
  });

  it("does not mark a mixed set permanent", () => {
    const combined = intersectActionAvailability([
      resolveMessageActions(input({ role: "inbox" })),
      resolveMessageActions(input({ role: "trash" })),
    ]);
    expect(combined.delete.permanent).toBe(false);
    expect(combined.delete.labelKey).toBe("mail.action.delete");
  });

  it("collapses a thread whose members live in different folders", () => {
    const combined = intersectActionAvailability([
      resolveMessageActions(input({ role: "inbox", isThread: true })),
      resolveMessageActions(input({ role: "sent", isThread: true })),
    ]);
    expect(combined.reply.visible).toBe(true);
    // reply-all is valid for Inbox but not for Sent.
    expect(combined.replyAll.visible).toBe(false);
    expect(combined.archive.visible).toBe(false);
  });
});

describe("resolveBulkActions", () => {
  it("disables everything for an empty selection", () => {
    const bulk = resolveBulkActions([]);
    expect(bulk.archive.disabled).toBe(true);
    expect(bulk.delete.disabled).toBe(true);
    expect(bulk.markRead.disabled).toBe(true);
    expect(bulk.markUnread.disabled).toBe(true);
    expect(bulk.flag.disabled).toBe(true);
    expect(bulk.move.disabled).toBe(true);
    expect(bulk.restore.visible).toBe(false);
  });

  it("hides destructive actions unless every target supports them", () => {
    const mixed = resolveBulkActions([
      input({ role: "inbox" }),
      input({ role: "archive" }),
    ]);
    expect(mixed.archive.visible).toBe(false);
    expect(mixed.restore.visible).toBe(false);

    const allArchive = resolveBulkActions([
      input({ role: "archive" }),
      input({ role: "archive" }),
    ]);
    expect(allArchive.archive.visible).toBe(false);
    expect(allArchive.restore.visible).toBe(true);
    expect(allArchive.restore.disabled).toBe(false);
  });

  it("never escalates a mixed selection to a permanent delete", () => {
    const mixed = resolveBulkActions([
      input({ role: "inbox" }),
      input({ role: "trash" }),
    ]);
    expect(mixed.delete.visible).toBe(true);
    expect(mixed.delete.permanent).toBe(false);
    expect(mixed.delete.labelKey).toBe("mail.action.delete");

    const allTrash = resolveBulkActions([
      input({ role: "trash" }),
      input({ role: "trash" }),
    ]);
    expect(allTrash.delete.permanent).toBe(true);
    expect(allTrash.delete.labelKey).toBe("mail.action.deleteForever");
  });

  it("disables read/unread according to the whole collection", () => {
    const allRead = resolveBulkActions([
      input({ role: "inbox", seen: true }),
      input({ role: "inbox", seen: true }),
    ]);
    expect(allRead.markRead.visible).toBe(true);
    expect(allRead.markRead.disabled).toBe(true);
    expect(allRead.markUnread.disabled).toBe(false);

    const allUnread = resolveBulkActions([
      input({ role: "inbox", seen: false }),
      input({ role: "inbox", seen: false }),
    ]);
    expect(allUnread.markRead.disabled).toBe(false);
    expect(allUnread.markUnread.disabled).toBe(true);
  });

  it("flag uses !allFlagged for its label and value", () => {
    const allFlagged = resolveBulkActions([
      input({ role: "inbox", flagged: true }),
      input({ role: "inbox", flagged: true }),
    ]);
    expect(allFlagged.flag.labelKey).toBe("mail.action.unflag");
    expect(allFlagged.flag.value).toBe(false);

    const mixed = resolveBulkActions([
      input({ role: "inbox", flagged: true }),
      input({ role: "inbox", flagged: false }),
    ]);
    expect(mixed.flag.labelKey).toBe("mail.action.flag");
    expect(mixed.flag.value).toBe(true);
  });

  it("hides spam when the selection mixes junk and non-junk", () => {
    const mixed = resolveBulkActions([
      input({ role: "inbox" }),
      input({ role: "junk" }),
    ]);
    expect(mixed.junk.visible).toBe(false);
  });

  it("hides read/flag when any target is a draft, trash or junk", () => {
    const bulk = resolveBulkActions([
      input({ role: "inbox" }),
      input({ role: "trash" }),
    ]);
    expect(bulk.markRead.visible).toBe(false);
    expect(bulk.flag.visible).toBe(false);
  });
});

describe("resolveSwipeActions", () => {
  it("normal rows archive right and delete left", () => {
    const swipe = resolveSwipeActions(input({ role: "inbox" }));
    expect(swipe.right?.kind).toBe("archive");
    expect(swipe.left?.kind).toBe("delete");
  });

  it("trash and junk restore right and stay inert left", () => {
    for (const role of ["trash", "junk"] as const) {
      const swipe = resolveSwipeActions(input({ role }));
      expect(swipe.right?.kind, role).toBe("restore");
      expect(swipe.left, role).toBeNull();
    }
  });

  it("drafts and outbox only discard on the left", () => {
    const draft = resolveSwipeActions(input({ role: "drafts", isDraft: true }));
    expect(draft.left?.kind).toBe("delete");
    expect(draft.left?.labelKey).toBe("mail.action.deleteDraft");
    expect(draft.right).toBeNull();

    const outbox = resolveSwipeActions(input({ role: null, isOutbox: true }));
    expect(outbox.left?.kind).toBe("delete");
    expect(outbox.left?.labelKey).toBe("mail.outbox.discard");
    expect(outbox.right).toBeNull();
  });

  it("sent only deletes on the left", () => {
    const swipe = resolveSwipeActions(input({ role: "sent" }));
    expect(swipe.left?.kind).toBe("delete");
    expect(swipe.right).toBeNull();
  });

  it("archive rows restore right and delete left", () => {
    const swipe = resolveSwipeActions(input({ role: "archive" }));
    expect(swipe.right?.kind).toBe("restore");
    expect(swipe.left?.kind).toBe("delete");
  });

  it("POP3/local offer no archive/restore swipe", () => {
    const normal = resolveSwipeActions(
      input({ role: "inbox", canArchive: false, canRestore: false }),
    );
    expect(normal.right).toBeNull();
    expect(normal.left?.kind).toBe("delete");

    const trash = resolveSwipeActions(
      input({ role: "trash", canArchive: false, canRestore: false }),
    );
    expect(trash.right).toBeNull();
    expect(trash.left).toBeNull();
  });
});

describe("filterMoveTargets", () => {
  const choices = [
    { accountId: "a", folderId: "inbox", isSelectable: true, name: "Inbox" },
    { accountId: "a", folderId: "archive", isSelectable: true, name: "Archive" },
    { accountId: "a", folderId: "container", isSelectable: false, name: "Group" },
    { accountId: "b", folderId: "b-inbox", isSelectable: true, name: "B Inbox" },
  ];

  it("keeps same-account selectable folders and drops the current one", () => {
    const result = filterMoveTargets(choices, [{ accountId: "a", folderId: "inbox" }]);
    expect(result.map((entry) => entry.folderId)).toEqual(["archive"]);
  });

  it("returns nothing for a multi-account selection", () => {
    const result = filterMoveTargets(choices, [
      { accountId: "a", folderId: "inbox" },
      { accountId: "b", folderId: "b-inbox" },
    ]);
    expect(result).toEqual([]);
  });

  it("keeps a folder that only some targets already sit in", () => {
    const result = filterMoveTargets(choices, [
      { accountId: "a", folderId: "inbox" },
      { accountId: "a", folderId: "archive" },
    ]);
    expect(result.map((entry) => entry.folderId)).toEqual(["inbox", "archive"]);
  });
});
