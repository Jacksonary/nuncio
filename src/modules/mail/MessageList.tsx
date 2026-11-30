/**
 * Middle pane: search + filters, date-grouped virtualized message list,
 * multi-selection, batch bar, thread expansion, drag source and the full
 * message context menu.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  Archive16Regular,
  ArrowForward16Regular,
  ArrowMove20Regular,
  ArrowReply16Regular,
  ArrowReplyAll16Regular,
  ArrowSync16Regular,
  Attach16Regular,
  ChatMultiple16Regular,
  CheckboxChecked16Regular,
  Delete16Regular,
  DocumentEdit16Regular,
  Flag16Regular,
  Important16Regular,
  Mail16Regular,
  MailInbox16Regular,
  MailRead16Regular,
  MailUnread16Regular,
  Options16Regular,
  Open16Regular,
  Print16Regular,
  Save16Regular,
  Search16Regular,
  SelectAllOn16Regular,
  Send16Regular,
  TaskListSquareLtr16Regular,
  Warning16Regular,
} from "@fluentui/react-icons";
import {
  Avatar,
  BulkBar,
  Button,
  Checkbox,
  DatePicker,
  EmptyState,
  IconButton,
  Input,
  Menu,
  MenuButton,
  ModuleSyncStatus,
  SearchBox,
  Spinner,
  Switch,
  ToggleButton,
  Tooltip,
  VirtualList,
  type VirtualListHandle,
  confirm,
  toast,
  type MenuEntry,
} from "@/components";
import {
  app,
  compose as composeApi,
  folders as foldersApi,
  isIpcError,
  messages as messagesApi,
  outbox as outboxApi,
  sync as syncApi,
} from "@/ipc/api";
import type {
  Folder,
  FolderRole,
  MailFilter,
  MailScope,
  MessageListQuery,
  MessageSummary,
  ReplyMode,
  SearchQuery,
} from "@/ipc/types";
import { formatListDate } from "@/lib/format";
import { formatShortcut } from "@/lib/hotkeys";
import { t, useT } from "@/lib/i18n";
import { queryKeys } from "@/lib/queryKeys";
import { useShellStore } from "@/lib/store";
import {
  deletePlan,
  messageActionToast,
  undoLastMessageAction,
  useMessageActions,
} from "./actions";
import { onMailCommand } from "./commands";
import {
  filterMoveTargets,
  intersectActionAvailability,
  resolveBulkActions,
  resolveMessageActions,
  resolveSwipeActions,
  type ActionAvailabilityMap,
  type MessageActionInput,
  type SwipeActionAvailability,
} from "./actionAvailability";
import { openTaskFromMessage } from "./taskDialog";
import { useMailCompose } from "./composeIntegration";
import {
  EMPTY_SELECTION,
  actionTargets,
  buildMessageRows,
  constrainToResultSet,
  emptyStateCopy,
  messageIds,
  firstAppendedRowIndex,
  nextAfterRemoval,
  parseUnifiedFolderId,
  safeFilename,
  searchCoverageNotice,
  selectionReducer,
  unreadIndicator,
  type DateGroupKey,
  type MessageRow,
} from "./logic";
import {
  folderRoleKey,
  useAllFolders,
  useFolderChoices,
  useMailAccounts,
  useMailSettings,
  useMailSyncing,
  useUnifiedAccounts,
  type FolderChoice,
} from "./queries";
import { useConversationView } from "./conversationPrefs";
import { isOutboxMessageId, outboxItemId, outboxStatusKey, parseOutboxStatus } from "./outbox";
import { SwipeableRow, type SwipeAction, type SwipeActionDescriptor } from "./SwipeRow";
import styles from "./mail.module.css";

function errorText(error: unknown): string {
  if (isIpcError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function folderTitle(folder: Folder | null, unifiedRole: FolderRole | null, tt: ReturnType<typeof useT>): string {
  if (unifiedRole) {
    const key = folderRoleKey(unifiedRole);
    const value = tt(key);
    return value === key ? unifiedRole : value;
  }
  if (!folder) return "";
  const key = folderRoleKey(folder.role);
  const value = tt(key);
  if (value !== key && folder.role !== "other") return value;
  return folder.name || value;
}

function groupLabelKey(group: DateGroupKey): string {
  return `mail.list.group.${group}`;
}

function senderName(summary: MessageSummary): string {
  const from = summary.from;
  if (!from) return t("mail.list.unknownSender");
  return from.name?.trim() || from.email;
}

/**
 * Folders a Move menu may offer for these messages: same account, selectable
 * only, and never the folder every target already sits in. A multi-account
 * selection has no single destination, so it gets no menu.
 */
function moveTargetsFor(
  choices: readonly FolderChoice[],
  summaries: readonly MessageSummary[],
): FolderChoice[] {
  const projected = choices.map((choice) => ({
    choice,
    accountId: choice.account.id,
    folderId: choice.folder.id,
    isSelectable: choice.folder.isSelectable,
  }));
  return filterMoveTargets(projected, summaries).map((entry) => entry.choice);
}

/** Row height of the fixed list density, used for scroll/virtual-list estimates. */
const ROW_ESTIMATE = 76;
const ROW_STYLE: CSSProperties = { ["--row-min" as string]: "70px" };

function openMessageWindow(messageId: string, subject: string, print = false): void {
  const route = print ? `/message/${messageId}?print=1` : `/message/${messageId}`;
  if (!isTauri()) {
    if (typeof window !== "undefined") window.location.hash = `#${route}`;
    return;
  }
  app.openWindow(route, subject || t("shell.window.message")).catch((error: unknown) => {
    console.warn("[mail] open message window failed", error);
    if (typeof window !== "undefined") window.location.hash = `#${route}`;
  });
}

interface ThreadMembersProps {
  accountId: string;
  threadId: string;
  selectedId: string | null;
  onSelect: (summary: MessageSummary) => void;
}

function ThreadMembers({ accountId, threadId, selectedId, onSelect }: ThreadMembersProps) {
  const tt = useT();
  const query = useQuery({
    queryKey: queryKeys.thread(accountId, threadId),
    queryFn: () => messagesApi.thread(accountId, threadId),
    staleTime: 15_000,
  });
  if (query.isLoading) {
    return (
      <div className={styles.threadLoading}>
        <Spinner size="tiny" />
      </div>
    );
  }
  const members = query.data ?? [];
  return (
    <div className={styles.threadMembers} role="group" aria-label={tt("mail.list.threadMembers")}>
      {members.map((member) => (
        <div
          key={member.id}
          className={[styles.threadMember, !member.seen ? styles.threadMemberUnread : ""]
            .filter(Boolean)
            .join(" ")}
          role="option"
          aria-selected={member.id === selectedId}
          tabIndex={0}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(member);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            onSelect(member);
          }}
        >
          <Avatar
            name={member.from?.name}
            email={member.from?.email}
            size={20}
            className={styles.threadAvatar}
          />
          <span className={styles.threadSender}>{senderName(member)}</span>
          <span className={styles.threadSubject}>
            {member.subject || tt("mail.list.noSubject")}
          </span>
          {member.hasAttachments ? <AttachMark /> : null}
          <span className={styles.threadDate}>{formatListDate(member.date)}</span>
        </div>
      ))}
    </div>
  );
}

function AttachMark() {
  return <span className={styles.inlineIcon} aria-hidden="true"><Attach16Regular /></span>;
}

export function MessageList() {
  const tt = useT();
  const selection = useShellStore((state) => state.selection.mail);
  const setSelection = useShellStore((state) => state.setSelection);
  const closeInlineCompose = useShellStore((state) => state.closeInlineCompose);

  const accounts = useMailAccounts();
  const unifiedAccounts = useUnifiedAccounts();
  const folders = useAllFolders(accounts);
  const folderChoices = useFolderChoices(accounts, folders);
  const mailSettings = useMailSettings();
  const { apply } = useMessageActions();
  const compose = useMailCompose();
  const queryClient = useQueryClient();

  const folderId = selection.folderId;
  const messageId = selection.messageId;
  const folder = folderId ? folders.byId.get(folderId) ?? null : null;
  const unifiedRole = parseUnifiedFolderId(folderId);
  const outboxView = folder?.role === "outbox" || unifiedRole === "outbox";

  const [searchInput, setSearchInput] = useState("");
  const [searchText, setSearchText] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advanced, setAdvanced] = useState({
    from: "",
    to: "",
    subject: "",
    hasAttachment: false,
    unread: false,
    flagged: false,
    dateFrom: null as string | null,
    dateTo: null as string | null,
    includeServer: false,
  });
  const [filter, setFilter] = useState<MailFilter>("all");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selected, dispatchSelection] = useReducer(selectionReducer, EMPTY_SELECTION);
  const [expandedThreads, setExpandedThreads] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<{
    summary: MessageSummary;
    point: { x: number; y: number };
  } | null>(null);
  const [hoverMenu, setHoverMenu] = useState<{
    summary: MessageSummary;
    point: { x: number; y: number };
  } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listWrapRef = useRef<HTMLDivElement | null>(null);

  // Per mailbox: a real folder uses its account's choice, the unified views
  // share one. The global setting is only the default.
  const [conversation, setConversation] = useConversationView(
    folder?.accountId ?? null,
    mailSettings.conversationView,
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchText(searchInput.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Where you are is what gets searched: inside a real folder the search stays
  // in that folder; the unified "all accounts" views (no single folder) search
  // every account. There is deliberately no switch between the two — widening
  // a search is what the unified views are for.
  const effectiveFolder = folder;
  const subscriptionAccounts = useMemo(() => {
    if (folder) return [folder.accountId];
    if (unifiedRole) return unifiedAccounts.map((account) => account.id);
    return accounts.map((account) => account.id);
  }, [accounts, folder, unifiedAccounts, unifiedRole]);
  const syncing = useMailSyncing(subscriptionAccounts);
  // Manual sync follows the view, not a null fallback: a folder syncs its own
  // account, a unified view syncs exactly the accounts it covers, and a
  // cross-account search syncs every mail account it searched. With no view
  // resolved yet there is nothing honest to sync, so stay empty instead of
  // quietly syncing every account.
  const syncAccountIds = useMemo(() => {
    if (searchText && folder === null) {
      return accounts.map((account) => account.id);
    }
    if (folder) return [folder.accountId];
    if (unifiedRole) return unifiedAccounts.map((account) => account.id);
    return [];
  }, [accounts, folder, searchText, unifiedAccounts, unifiedRole]);

  const scope = useMemo<MailScope | null>(() => {
    if (searchText) {
      const query: SearchQuery = {
        text: searchText,
        accountId: effectiveFolder?.accountId ?? null,
        folderId: effectiveFolder?.id ?? null,
        from: advanced.from.trim() || null,
        to: advanced.to.trim() || null,
        subject: advanced.subject.trim() || null,
        hasAttachment: advanced.hasAttachment ? true : null,
        unread: advanced.unread ? true : null,
        flagged: advanced.flagged ? true : null,
        dateFrom: advanced.dateFrom,
        dateTo: advanced.dateTo,
        includeServer: advanced.includeServer,
      };
      return { kind: "search", query };
    }
    if (unifiedRole) return { kind: "unified", role: unifiedRole };
    if (folder) return { kind: "folder", folderId: folder.id };
    return null;
  }, [advanced, effectiveFolder, folder, searchText, unifiedRole]);

  // A real folder decides by its own role; a unified view by its role. A
  // cross-account search has neither and still shows unread state.
  const listRole = folder?.role ?? unifiedRole ?? null;

  const listQuery = useMemo<MessageListQuery>(
    () => ({
      scope: scope ?? { kind: "folder", folderId: "" },
      filter,
      conversation,
      cursor: null,
      limit: 100,
    }),
    [conversation, filter, scope],
  );

  // The selection is component state, so switching folder, unified role,
  // search or filter leaves ids from the previous list behind and the bulk bar
  // keeps showing the old count. The query *is* the scope: when its identity
  // changes, drop the selection in one place. Stringifying keeps object
  // identity churn (a folder refetch) from firing the reset for no reason.
  const scopeKey = useMemo(() => JSON.stringify({ scope, filter }), [filter, scope]);
  useEffect(() => {
    dispatchSelection({ type: "clear" });
  }, [scopeKey]);

  // Selection mode and the filter belong to the mailbox being looked at. This
  // component stays mounted across folder/account switches, so without this
  // they leak: ticking boxes in one account left every other account in
  // selection mode too. `folderId` covers real folders and the unified views;
  // searching or filtering inside one folder deliberately does not reset them.
  useEffect(() => {
    setSelectionMode(false);
    setFilter("all");
  }, [folderId]);

  const list = useInfiniteQuery({
    queryKey: queryKeys.messages(listQuery),
    queryFn: ({ pageParam }) =>
      messagesApi.list({ ...listQuery, cursor: (pageParam as string | null) ?? null }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: scope !== null,
    staleTime: 15_000,
  });

  const summaries = useMemo(
    () => (list.data?.pages ?? []).flatMap((page) => page.items),
    [list.data],
  );
  const rows = useMemo(
    () =>
      buildMessageRows(
        [...summaries].sort((a, b) => b.date.localeCompare(a.date)),
        now,
        1,
      ),
    [now, summaries],
  );
  const orderedIds = useMemo(() => messageIds(rows), [rows]);
  const accountById = useMemo(() => {
    const map = new Map<string, (typeof accounts)[number]>();
    for (const account of accounts) map.set(account.id, account);
    return map;
  }, [accounts]);
  const summaryById = useMemo(() => {
    const map = new Map<string, MessageSummary>();
    for (const summary of summaries) map.set(summary.id, summary);
    return map;
  }, [summaries]);

  const activeMessage = messageId ? summaryById.get(messageId) ?? null : null;
  const targets = useMemo(() => actionTargets(selected, messageId), [messageId, selected]);

  /**
   * Resolver input for one message. The role always comes from the message's
   * own folder (`summary.folderId`), never from the folder selected in the
   * sidebar: a global search can mix rows from several folders and accounts.
   */
  const actionInputFor = useCallback(
    (summary: MessageSummary): MessageActionInput => {
      const outbox = isOutboxMessageId(summary.id);
      const account = accountById.get(summary.accountId);
      const inboxExists = (folders.byAccount.get(summary.accountId) ?? []).some(
        (candidate) => candidate.role === "inbox",
      );
      // The backend skips archive for `is_local_only` providers (POP3/local),
      // and restore needs a real Inbox to move into.
      const serverMailbox =
        account !== undefined && account.provider !== "pop3" && account.provider !== "local";
      const ownRole = folders.byId.get(summary.folderId)?.role;
      // Never fall back to the unified view's role: a cross-account search can
      // mix folders, so an unresolved folder is treated as a normal one. A
      // real folder view may fall back to its own role while folders load.
      return {
        role: outbox ? "outbox" : ownRole ?? folder?.role ?? null,
        isDraft: summary.isDraft,
        isOutbox: outbox,
        outboxState: outbox ? parseOutboxStatus(summary.preview).state : null,
        seen: summary.seen,
        flagged: summary.flagged,
        isThread: summary.threadCount > 1,
        canArchive: serverMailbox && inboxExists,
        canRestore: serverMailbox && inboxExists,
      };
    },
    [accountById, folder?.role, folders.byAccount, folders.byId],
  );

  /**
   * Resolver inputs for a row, expanded to the conversation's members when the
   * thread is already cached. Thread actions must be valid for every member
   * (Gmail conversations can span folders); an uncached thread falls back to
   * the row's own role, and the backend still decides per message.
   */
  const actionInputsFor = useCallback(
    (summary: MessageSummary): MessageActionInput[] => {
      if (summary.threadCount > 1) {
        const members = queryClient.getQueryData<MessageSummary[]>(
          queryKeys.thread(summary.accountId, summary.threadId),
        );
        if (members && members.length > 0) return members.map(actionInputFor);
      }
      return [actionInputFor(summary)];
    },
    [actionInputFor, queryClient],
  );

  const availabilityFor = useCallback(
    (summaries: readonly MessageSummary[]): ActionAvailabilityMap =>
      intersectActionAvailability(
        summaries.flatMap(actionInputsFor).map(resolveMessageActions),
      ),
    [actionInputsFor],
  );

  // The bulk bar, its Move menu and the shortcuts all act on the same set.
  const bulkTargets = selected.ids;
  const bulkActions = useMemo(
    () =>
      resolveBulkActions(
        bulkTargets.flatMap((id) => {
          const summary = summaryById.get(id);
          return summary ? actionInputsFor(summary) : [];
        }),
      ),
    [actionInputsFor, bulkTargets, summaryById],
  );
  const targetAvailability = useMemo(
    () =>
      availabilityFor(
        targets
          .map((id) => summaryById.get(id))
          .filter((summary): summary is MessageSummary => Boolean(summary)),
      ),
    [availabilityFor, summaryById, targets],
  );

  const setActive = useCallback(
    (id: string | null) => {
      setSelection("mail", { messageId: id });
    },
    [setSelection],
  );

  const invalidateOutbox = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["messages"] });
    void queryClient.invalidateQueries({ queryKey: ["folders"] });
    void queryClient.invalidateQueries({ queryKey: ["unifiedCounts"] });
    void queryClient.invalidateQueries({ queryKey: ["message"] });
  }, [queryClient]);


  // Scroll through the virtualizer (measured row positions) rather than a
  // hand-estimated pixel offset: real rows are taller than ROW_ESTIMATE, so an
  // estimate lands dozens of rows away in a long list.
  const listHandleRef = useRef<VirtualListHandle | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const [settleScroll, setSettleScroll] = useState<{ id: string; rows: MessageRow[] } | null>(
    null,
  );

  const scrollToRows = useCallback((id: string, source: MessageRow[]) => {
    const rowIndex = source.findIndex((row) => row.kind === "message" && row.summary.id === id);
    if (rowIndex >= 0) listHandleRef.current?.scrollToIndex(rowIndex, { align: "auto" });
  }, []);

  /**
   * `settle` is for rows about to change (delete/move): the target is scrolled
   * to now and again once the next rows render, because the callers run before
   * the list has re-rendered without the removed rows.
   */
  const scrollToMessage = useCallback(
    (id: string, settle = false) => {
      if (settle) setSettleScroll({ id, rows: rowsRef.current });
      else scrollToRows(id, rowsRef.current);
    },
    [scrollToRows],
  );

  useEffect(() => {
    if (!settleScroll) return;
    scrollToRows(settleScroll.id, rows);
    if (rows !== settleScroll.rows) {
      setSettleScroll(null);
      return;
    }
    const timer = window.setTimeout(() => setSettleScroll(null), 3000);
    return () => window.clearTimeout(timer);
  }, [rows, scrollToRows, settleScroll]);

  const navigate = useCallback(
    (delta: 1 | -1) => {
      if (orderedIds.length === 0) return;
      const index = messageId ? orderedIds.indexOf(messageId) : -1;
      let nextIndex: number;
      if (index < 0) nextIndex = delta > 0 ? 0 : orderedIds.length - 1;
      else nextIndex = Math.min(orderedIds.length - 1, Math.max(0, index + delta));
      const nextId = orderedIds[nextIndex];
      if (!nextId) return;
      setActive(nextId);
      dispatchSelection({ type: "replace", ids: [nextId] });
      scrollToMessage(nextId);
    },
    [messageId, orderedIds, scrollToMessage, setActive],
  );

  const threadMetaFor = useCallback(
    (ids: string[]): { threadId: string; accountId: string; count: number } | null => {
      if (!conversation || ids.length !== 1) return null;
      const first = ids[0] ? summaryById.get(ids[0]) : undefined;
      if (!first || first.threadCount <= 1) return null;
      return {
        threadId: first.threadId,
        accountId: first.accountId,
        count: first.threadCount,
      };
    },
    [conversation, summaryById],
  );

  const runAction = useCallback(
    async (
      ids: string[],
      action: Parameters<typeof apply>[0]["action"],
      threadMeta?: { threadId: string; accountId: string; count: number } | null,
    ) => {
      // Defence in depth: even if a future refactor loses the scope reset, a
      // stale id must never reach the backend.
      const targets = constrainToResultSet(ids, orderedIds);
      if (targets.length === 0) return false;
      try {
        await apply({
          ids: targets,
          action,
          ...(threadMeta
            ? { threadIds: [threadMeta.threadId], accountId: threadMeta.accountId }
            : {}),
        });
        messageActionToast(action, threadMeta?.count ?? targets.length);
        return true;
      } catch {
        return false;
      }
    },
    [apply, orderedIds],
  );

  // Bulk actions are one-shot: a successful action puts the list back into its
  // normal state (selection mode off, nothing ticked) so the user does not
  // need a second click to leave selection mode. A failed action keeps the
  // selection so it can be retried without re-ticking every row.
  const runBulk = useCallback(async (action: () => Promise<boolean>) => {
    if (!(await action())) return;
    setSelectionMode(false);
    dispatchSelection({ type: "clear" });
  }, []);

  const deleteMessages = useCallback(
    async (requested: string[]): Promise<boolean> => {
      // The queued-message path below calls the API directly instead of going
      // through runAction, so guard here as well.
      let ids = constrainToResultSet(requested, orderedIds);
      if (ids.length === 0) return false;
      // Queued messages are not real rows: deleting one discards it from the
      // outbox (and is never undoable). Split them out first: a mixed input
      // must never let the outbox's permanent discard swallow real messages.
      const outboxIds = ids.filter(isOutboxMessageId);
      const normalIds = ids.filter((id) => !isOutboxMessageId(id));
      if (outboxIds.length > 0) {
        const ok = await confirm({
          title: tt("mail.outbox.deleteTitle"),
          message:
            outboxIds.length > 1
              ? tt("mail.outbox.deleteMessageMany", { count: outboxIds.length })
              : tt("mail.outbox.deleteMessage"),
          confirmLabel: tt("mail.action.delete"),
          danger: true,
        });
        if (!ok) return false;
        try {
          for (const id of outboxIds) {
            await messagesApi.act([id], { kind: "delete", permanent: true });
          }
          dispatchSelection({ type: "remove", ids: outboxIds });
          if (messageId && outboxIds.includes(messageId)) setActive(null);
          toast.success(tt("mail.outbox.deleted"));
          invalidateOutbox();
        } catch (error) {
          toast.error(tt("mail.outbox.deleteFailed"), errorText(error));
          return false;
        }
        // Real messages continue through the normal (non-permanent-unless-
        // already-in-Trash) path below.
        if (normalIds.length === 0) return true;
        ids = normalIds;
      }
      // Decide per message, from each message's OWN folder: a global search can
      // mix Trash rows with Inbox rows, so the sidebar's folder says nothing
      // about what a given id will become. A collapsed conversation expands to
      // its members too, when the thread is cached: a thread must never be
      // described as permanent while one member would only move to Trash. The
      // backend reaches the same verdict independently, which is what makes the
      // confirmation honest.
      const planTargets: MessageSummary[] = [];
      for (const id of ids) {
        const summary = summaryById.get(id);
        if (!summary) continue;
        if (summary.threadCount > 1) {
          const members = queryClient.getQueryData<MessageSummary[]>(
            queryKeys.thread(summary.accountId, summary.threadId),
          );
          if (members && members.length > 0) {
            planTargets.push(...members);
            continue;
          }
        }
        planTargets.push(summary);
      }
      const plan = deletePlan(
        planTargets,
        (id) => folders.byId.get(id)?.role,
      );
      // A missing/empty plan must not be read as "everything is permanent":
      // the backend normalises a non-permanent delete per message anyway.
      const permanent = planTargets.length > 0 && plan.move === 0;
      const single = ids.length === 1 ? summaryById.get(ids[0] ?? "") : undefined;
      const singleDraft = Boolean(
        single &&
          (single.isDraft || folders.byId.get(single.folderId)?.role === "drafts"),
      );
      // Deleting always asks first, with wording that matches what will happen.
      const confirmed = await confirm({
        title: permanent ? tt("mail.list.deletePermanentTitle") : tt("mail.list.deleteTitle"),
        message:
          plan.move > 0 && plan.permanent > 0
            ? tt("mail.list.deleteMixedMessage", {
                move: plan.move,
                permanent: plan.permanent,
              })
            : plan.permanent > 1
              ? tt("mail.list.deletePermanentMessageMany", { count: plan.permanent })
              : plan.permanent === 1
                ? tt("mail.list.deletePermanentMessage")
                : plan.move > 1
                  ? tt("mail.list.deleteMessageMany", { count: plan.move })
                  : tt("mail.list.deleteMessage"),
        confirmLabel: tt(
          plan.move === 0
            ? singleDraft
              ? "mail.action.deleteDraft"
              : "mail.action.deleteForever"
            : "mail.action.delete",
        ),
        danger: true,
      });
      if (!confirmed) return false;
      const removed = new Set(ids);
      // A mixed input may already have discarded the open outbox row above.
      const current = messageId && outboxIds.includes(messageId) ? null : messageId;
      const next = nextAfterRemoval(orderedIds, removed, current);
      const ok = await runAction(ids, { kind: "delete", permanent }, threadMetaFor(ids));
      if (!ok) return false;
      dispatchSelection({ type: "remove", ids });
      setActive(next);
      // The open message survives a removal elsewhere: leave the scroll alone.
      if (next && next !== current) scrollToMessage(next, true);
      return true;
    },
    [
      folder?.role,
      folders.byId,
      invalidateOutbox,
      messageId,
      orderedIds,
      queryClient,
      runAction,
      scrollToMessage,
      setActive,
      summaryById,
      threadMetaFor,
      tt,
      unifiedRole,
    ],
  );

  const archiveMessages = useCallback(
    async (ids: string[]): Promise<boolean> => {
      if (ids.length === 0 || ids.some(isOutboxMessageId)) return false;
      const removed = new Set(ids);
      const next = nextAfterRemoval(orderedIds, removed, messageId);
      const ok = await runAction(ids, { kind: "archive" }, threadMetaFor(ids));
      if (!ok) return false;
      dispatchSelection({ type: "remove", ids });
      setActive(next);
      if (next && next !== messageId) scrollToMessage(next, true);
      return true;
    },
    [messageId, orderedIds, runAction, scrollToMessage, setActive, threadMetaFor],
  );

  const setSeen = useCallback(
    (ids: string[], value: boolean): Promise<boolean> =>
      runAction(ids, { kind: "setSeen", value }, threadMetaFor(ids)),
    [runAction, threadMetaFor],
  );

  const setFlagged = useCallback(
    (ids: string[], value: boolean): Promise<boolean> =>
      runAction(ids, { kind: "setFlagged", value }, threadMetaFor(ids)),
    [runAction, threadMetaFor],
  );

  const moveMessages = useCallback(
    async (ids: string[], targetFolderId: string): Promise<boolean> => {
      if (ids.length === 0 || ids.some(isOutboxMessageId)) return false;
      const removed = new Set(ids);
      const next = nextAfterRemoval(orderedIds, removed, messageId);
      const ok = await runAction(
        ids,
        { kind: "move", folderId: targetFolderId },
        threadMetaFor(ids),
      );
      if (!ok) return false;
      dispatchSelection({ type: "remove", ids });
      if (next) setActive(next);
      if (next && next !== messageId) scrollToMessage(next, true);
      return true;
    },
    [messageId, orderedIds, runAction, scrollToMessage, setActive, threadMetaFor],
  );

  /**
   * Restore = move each message back to its own account's Inbox. A unified
   * selection can span accounts, so the ids are grouped per Inbox folder and
   * sent as one move per account.
   */
  const restoreMessages = useCallback(
    async (requested: string[]): Promise<boolean> => {
      const ids = constrainToResultSet(requested, orderedIds);
      if (ids.length === 0 || ids.some(isOutboxMessageId)) return false;
      const groups = new Map<string, string[]>();
      for (const id of ids) {
        const summary = summaryById.get(id);
        const inbox = summary
          ? (folders.byAccount.get(summary.accountId) ?? []).find(
              (folder) => folder.role === "inbox",
            )
          : undefined;
        if (!inbox) return false;
        const group = groups.get(inbox.id) ?? [];
        group.push(id);
        groups.set(inbox.id, group);
      }
      const restoredIds: string[] = [];
      for (const [folderId, groupIds] of groups) {
        const ok = await runAction(
          groupIds,
          { kind: "move", folderId },
          threadMetaFor(groupIds),
        );
        if (!ok) {
          // Never claim the whole selection left when only earlier accounts
          // were restored: drop just the ids the backend actually accepted.
          if (restoredIds.length > 0) {
            const restored = new Set(restoredIds);
            dispatchSelection({ type: "remove", ids: restoredIds });
            const next = nextAfterRemoval(orderedIds, restored, messageId);
            if (next && next !== messageId) {
              setActive(next);
              scrollToMessage(next, true);
            }
          }
          return false;
        }
        restoredIds.push(...groupIds);
      }
      if (restoredIds.length === 0) return false;
      const removed = new Set(ids);
      const next = nextAfterRemoval(orderedIds, removed, messageId);
      dispatchSelection({ type: "remove", ids });
      setActive(next);
      if (next && next !== messageId) scrollToMessage(next, true);
      return true;
    },
    [
      folders.byAccount,
      messageId,
      orderedIds,
      runAction,
      scrollToMessage,
      setActive,
      summaryById,
      threadMetaFor,
    ],
  );

  const markJunk = useCallback(
    async (ids: string[], value: boolean) => {
      if (ids.some(isOutboxMessageId)) return;
      const ok = await runAction(ids, { kind: "markJunk", value }, threadMetaFor(ids));
      if (ok) dispatchSelection({ type: "remove", ids });
    },
    [runAction, threadMetaFor],
  );

  const retryOutbox = useCallback(
    async (outboxMessageId: string) => {
      const itemId = outboxItemId(outboxMessageId);
      if (!itemId) return;
      try {
        await outboxApi.retry(itemId);
        toast.success(tt("mail.outbox.retried"));
        invalidateOutbox();
      } catch (error) {
        toast.error(tt("mail.outbox.retryFailed"), errorText(error));
      }
    },
    [invalidateOutbox, tt],
  );

  const retryAllOutbox = useCallback(async () => {
    try {
      await outboxApi.retry(null);
      toast.success(tt("mail.outbox.retryAllStarted"));
      invalidateOutbox();
    } catch (error) {
      toast.error(tt("mail.outbox.retryFailed"), errorText(error));
    }
  }, [invalidateOutbox, tt]);

  const cancelOutbox = useCallback(
    async (summary: MessageSummary) => {
      const itemId = outboxItemId(summary.id);
      if (!itemId) return;
      try {
        const draft = await outboxApi.cancel(itemId);
        compose.openDraftData(draft);
        if (messageId === summary.id) setActive(null);
        toast.success(tt("mail.outbox.cancelled"));
        invalidateOutbox();
      } catch (error) {
        toast.error(tt("mail.outbox.cancelFailed"), errorText(error));
      }
    },
    [compose, invalidateOutbox, messageId, setActive, tt],
  );

  const deleteOutbox = useCallback(
    async (summary: MessageSummary) => {
      const ok = await confirm({
        title: tt("mail.outbox.deleteTitle"),
        message: tt("mail.outbox.deleteMessage"),
        confirmLabel: tt("mail.action.delete"),
        danger: true,
      });
      if (!ok) return;
      try {
        await messagesApi.act([summary.id], { kind: "delete", permanent: true });
        dispatchSelection({ type: "remove", ids: [summary.id] });
        if (messageId === summary.id) setActive(null);
        toast.success(tt("mail.outbox.deleted"));
        invalidateOutbox();
      } catch (error) {
        toast.error(tt("mail.outbox.deleteFailed"), errorText(error));
      }
    },
    [invalidateOutbox, messageId, setActive, tt],
  );

  // Swipe actions follow each row's own folder role (SwipeRow: touch/pen
  // only). A Trash/Junk row offers restore on the right and nothing
  // irreversible on the left; Drafts and the outbox only discard.
  const swipeDescriptor = useCallback(
    (action: SwipeActionAvailability | null): SwipeActionDescriptor | null => {
      if (!action) return null;
      const icon =
        action.kind === "delete" ? (
          <Delete16Regular />
        ) : action.kind === "restore" ? (
          <MailInbox16Regular />
        ) : (
          <Archive16Regular />
        );
      return {
        action: action.kind,
        label: tt(action.labelKey),
        icon,
        tone: action.tone,
      };
    },
    [tt],
  );

  const createTask = useCallback((summary: MessageSummary) => {
    openTaskFromMessage(summary);
  }, []);

  const saveAsEml = useCallback(
    async (summary: MessageSummary) => {
      try {
        const path = await saveDialog({
          defaultPath: `${safeFilename(summary.subject, tt("common.untitled"))}.eml`,
          filters: [{ name: tt("mail.action.saveAsFilter"), extensions: ["eml"] }],
        });
        if (!path) return;
        await messagesApi.saveEml(summary.id, path);
        toast.success(tt("mail.toast.savedEml"));
      } catch (error) {
        toast.error(tt("mail.toast.saveFailed"), errorText(error));
      }
    },
    [tt],
  );

  const keepLocalDraft = useCallback(
    async (summary: MessageSummary) => {
      try {
        await composeApi.keepLocalDraft(summary.id);
        toast.success(tt("mail.toast.keepLocalDraft"));
        void queryClient.invalidateQueries({ queryKey: ["messages"] });
      } catch (error) {
        toast.error(tt("mail.toast.keepLocalDraftFailed"), errorText(error));
      }
    },
    [queryClient, tt],
  );

  const reply = useCallback(
    (summary: MessageSummary, mode: ReplyMode) => {
      if (summary.isDraft) {
        void compose.openDraft(summary.id);
        return;
      }
      void compose.replyInline(summary.id, mode);
    },
    [closeInlineCompose, compose],
  );

  const handleSelect = useCallback(
    (summary: MessageSummary, event: ReactMouseEvent) => {
      closeInlineCompose();
      if (selectionMode) {
        dispatchSelection({ type: "toggle", id: summary.id });
        return;
      }
      if (event.shiftKey) {
        dispatchSelection({ type: "range", id: summary.id, ordered: orderedIds });
      } else if (event.metaKey || event.ctrlKey) {
        dispatchSelection({ type: "toggle", id: summary.id });
      } else {
        dispatchSelection({ type: "replace", ids: [summary.id] });
      }
      setActive(summary.id);
    },
    [closeInlineCompose, orderedIds, selectionMode, setActive],
  );

  const openContextMenu = useCallback(
    (summary: MessageSummary, event: ReactMouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      // Highlight the row the menu acts on, but do not open it: a right click
      // must not swap the reading pane. Menu commands still target this
      // message through the selection.
      if (!selected.ids.includes(summary.id)) {
        dispatchSelection({ type: "replace", ids: [summary.id] });
      }
      setContextMenu({ summary, point: { x: event.clientX, y: event.clientY } });
    },
    [selected.ids],
  );

  useEffect(() => {
    return onMailCommand((command) => {
      switch (command.type) {
        case "navigate":
          navigate(command.delta);
          break;
        case "openWindow":
          if (activeMessage) {
            openMessageWindow(activeMessage.id, activeMessage.subject);
          }
          break;
        case "delete":
          // Every shortcut goes through the resolver; a key that does not
          // apply to the current row is a silent no-op instead of an action
          // the user cannot see.
          if (targets.length > 0 && targetAvailability.delete.visible) {
            void deleteMessages(targets);
          }
          break;
        case "archive":
          if (targets.length > 0 && targetAvailability.archive.visible) {
            void archiveMessages(targets);
          }
          break;
        case "markRead":
          if (
            targets.length > 0 &&
            targetAvailability.read.visible &&
            targets.some((id) => !summaryById.get(id)?.seen)
          ) {
            void setSeen(targets, true);
          }
          break;
        case "markUnread":
          if (
            targets.length > 0 &&
            targetAvailability.read.visible &&
            targets.some((id) => summaryById.get(id)?.seen)
          ) {
            void setSeen(targets, false);
          }
          break;
        case "toggleFlag": {
          if (targets.length === 0 || !targetAvailability.flag.visible) break;
          const allFlagged = targets.every((id) => summaryById.get(id)?.flagged);
          void setFlagged(targets, !allFlagged);
          break;
        }
        case "selectAll":
          dispatchSelection({ type: "replace", ids: orderedIds });
          break;
        case "undo":
          void undoLastMessageAction();
          break;
        case "focusSearch":
          searchRef.current?.focus();
          searchRef.current?.select();
          break;
        case "move":
          if (targets.length > 0 && activeMessage) {
            setHoverMenu({ summary: activeMessage, point: { x: 32, y: 64 } });
          }
          break;
        default:
          break;
      }
    });
  }, [
    activeMessage,
    archiveMessages,
    createTask,
    deleteMessages,
    navigate,
    orderedIds,
    saveAsEml,
    setFlagged,
    setSeen,
    summaryById,
    summaries,
    targetAvailability,
    targets,
  ]);

  // "Load older mail": the server holds mail older than the sync window. Offered
  // for a real IMAP/Graph folder once the local list has no further page.
  const [older, setOlder] = useState<{ folderId: string; busy: boolean; exhausted: boolean } | null>(
    null,
  );
  const olderAccount = folder ? accountById.get(folder.accountId) : undefined;
  const canLoadOlder =
    folder !== null &&
    !searchText &&
    !outboxView &&
    folder.isSelectable &&
    olderAccount !== undefined &&
    olderAccount.provider !== "pop3" &&
    olderAccount.provider !== "local" &&
    (olderAccount.imap !== null || olderAccount.oauthProvider === "microsoft");
  const olderState = older && folder && older.folderId === folder.id ? older : null;
  // Row count before "load older"; once rows grow past it the first new row is
  // scrolled into view so the new mail is reachable without scrolling back up.
  const revealOlderFrom = useRef<number | null>(null);
  useEffect(() => {
    if (revealOlderFrom.current === null) return;
    const index = firstAppendedRowIndex(revealOlderFrom.current, rows.length);
    if (index === null) return;
    revealOlderFrom.current = null;
    listHandleRef.current?.scrollToIndex(index, { align: "auto" });
  }, [rows]);
  const loadOlder = useCallback(async () => {
    if (!folder || olderState?.busy) return;
    const target = folder.id;
    setOlder({ folderId: target, busy: true, exhausted: false });
    try {
      const result = await foldersApi.loadOlder(target);
      setOlder({ folderId: target, busy: false, exhausted: !result.hasMore });
      if (result.loaded > 0) {
        revealOlderFrom.current = rowsRef.current.length;
        window.setTimeout(() => {
          revealOlderFrom.current = null;
        }, 5000);
        await list.refetch();
      }
    } catch (error) {
      setOlder({ folderId: target, busy: false, exhausted: false });
      toast.error(tt("mail.list.loadOlderFailed"), errorText(error));
    }
  }, [folder, list, olderState?.busy, tt]);

  // The manual sync's own in-flight flag. The sync status events only cover the
  // part the backend reports as "syncing", so the button also tracks the call.
  const [syncBusy, setSyncBusy] = useState(false);
  const syncNow = useCallback(async () => {
    if (syncAccountIds.length === 0 || syncBusy) return;
    setSyncBusy(true);
    try {
      for (const accountId of syncAccountIds) {
        await syncApi.now(accountId, "mail");
      }
      toast.success(tt("mail.list.synced"));
    } catch (error) {
      toast.error(tt("mail.toast.actionFailed"), errorText(error));
    } finally {
      setSyncBusy(false);
    }
  }, [syncAccountIds, syncBusy, tt]);

  const moveMenuEntries = useMemo<MenuEntry[]>(() => {
    if (!bulkActions.move.visible) return [];
    const summaries = bulkTargets
      .map((id) => summaryById.get(id))
      .filter((summary): summary is MessageSummary => Boolean(summary));
    return moveTargetsFor(folderChoices, summaries).map((choice) => ({
      id: `move-${choice.folder.id}`,
      label: `${" ".repeat(choice.depth * 2)}${choice.folder.name || tt(folderRoleKey(choice.folder.role))}`,
      icon: <Archive16Regular />,
      onSelect: () => void runBulk(() => moveMessages(bulkTargets, choice.folder.id)),
    }));
  }, [
    bulkActions.move.visible,
    bulkTargets,
    folderChoices,
    moveMessages,
    runBulk,
    summaryById,
    tt,
  ]);

  const contextTargets = useMemo(() => {
    if (!contextMenu) return [];
    return selected.ids.includes(contextMenu.summary.id) && selected.ids.length > 0
      ? selected.ids
      : [contextMenu.summary.id];
  }, [contextMenu, selected.ids]);

  const contextMenuItems = useMemo<MenuEntry[]>(() => {
    const summary = contextMenu?.summary;
    if (!summary) return [];
    const contextSummaries = contextTargets
      .map((id) => summaryById.get(id))
      .filter((item): item is MessageSummary => Boolean(item));
    // Fall back to the clicked row if the list was refetched under the menu.
    const availability = availabilityFor(
      contextSummaries.length > 0 ? contextSummaries : [summary],
    );
    const items: MenuEntry[] = [];
    if (isOutboxMessageId(summary.id)) {
      if (availability.retry.visible) {
        items.push({
          id: "outbox-retry",
          label: tt("mail.outbox.retry"),
          icon: <ArrowSync16Regular />,
          onSelect: () => void retryOutbox(summary.id),
        });
      }
      if (availability.cancel.visible) {
        items.push({
          id: "outbox-cancel",
          label: tt("mail.outbox.cancel"),
          icon: <DocumentEdit16Regular />,
          onSelect: () => void cancelOutbox(summary),
        });
      }
      items.push({ type: "separator" });
      items.push({
        id: "outbox-delete",
        label: tt(availability.delete.labelKey),
        icon: <Delete16Regular />,
        danger: true,
        onSelect: () => void deleteOutbox(summary),
      });
      items.push(
        { type: "separator" },
        {
          id: "open-window",
          label: tt("mail.action.openWindow"),
          icon: <Open16Regular />,
          onSelect: () => openMessageWindow(summary.id, summary.subject),
        },
        {
          id: "print",
          label: tt("mail.action.print"),
          icon: <Print16Regular />,
          onSelect: () => openMessageWindow(summary.id, summary.subject, true),
        },
      );
      return items;
    }
    if (availability.editDraft.visible) {
      items.push({
        id: "open-draft",
        label: tt("mail.action.editDraft"),
        icon: <DocumentEdit16Regular />,
        onSelect: () => void compose.openDraft(summary.id),
      });
      if (summary.draftSyncState === "pendingConfirmation") {
        items.push({
          id: "keep-local-draft",
          label: tt("mail.action.keepLocalDraft"),
          icon: <Mail16Regular />,
          onSelect: () => void keepLocalDraft(summary),
        });
      }
    } else {
      if (availability.reply.visible) {
        items.push({
          id: "reply",
          label: tt("mail.action.reply"),
          icon: <ArrowReply16Regular />,
          shortcut: "Mod+R",
          onSelect: () => reply(summary, "reply"),
        });
      }
      if (availability.replyAll.visible) {
        items.push({
          id: "reply-all",
          label: tt("mail.action.replyAll"),
          icon: <ArrowReplyAll16Regular />,
          shortcut: "Mod+Shift+R",
          onSelect: () => reply(summary, "replyAll"),
        });
      }
      if (availability.forward.visible) {
        items.push({
          id: "forward",
          label: tt("mail.action.forward"),
          icon: <ArrowForward16Regular />,
          shortcut: "Mod+F",
          onSelect: () => reply(summary, "forward"),
        });
      }
    }
    if (availability.read.visible || availability.flag.visible) {
      items.push({ type: "separator" });
    }
    if (availability.read.visible) {
      items.push({
        id: "mark-read",
        label: tt(availability.read.labelKey),
        icon:
          availability.read.value === false ? <MailUnread16Regular /> : <MailRead16Regular />,
        onSelect: () => setSeen(contextTargets, availability.read.value ?? true),
      });
    }
    if (availability.flag.visible) {
      items.push({
        id: "flag",
        label: tt(availability.flag.labelKey),
        icon: <Flag16Regular />,
        checked: availability.flag.value === false,
        onSelect: () => setFlagged(contextTargets, availability.flag.value ?? true),
      });
    }
    const moveChoices = availability.move.visible
      ? moveTargetsFor(
          folderChoices,
          contextSummaries.length > 0 ? contextSummaries : [summary],
        )
      : [];
    if (moveChoices.length > 0) {
      items.push({
        id: "move",
        label: tt("mail.action.move"),
        icon: <ArrowMove20Regular />,
        submenu: moveChoices.map((choice) => ({
          id: `ctx-move-${choice.folder.id}`,
          label: `${" ".repeat(choice.depth * 2)}${choice.folder.name || tt(folderRoleKey(choice.folder.role))}`,
          onSelect: () => void moveMessages(contextTargets, choice.folder.id),
        })),
      });
    }
    if (availability.archive.visible) {
      items.push({
        id: "archive",
        label: tt("mail.action.archive"),
        icon: <Archive16Regular />,
        shortcut: "Backspace",
        onSelect: () => void archiveMessages(contextTargets),
      });
    }
    if (availability.restore.visible) {
      items.push({
        id: "restore",
        label: tt("mail.action.moveToInbox"),
        icon: <MailInbox16Regular />,
        onSelect: () => void restoreMessages(contextTargets),
      });
    }
    items.push({
      id: "delete",
      label: tt(availability.delete.labelKey),
      icon: <Delete16Regular />,
      danger: true,
      shortcut: "Del",
      onSelect: () => void deleteMessages(contextTargets),
    });
    // A mixed spam/not-spam selection has no single meaning for the action.
    if (availability.junk.visible && availability.junk.value !== undefined) {
      items.push({
        id: "junk",
        label: tt(availability.junk.labelKey),
        icon: <Flag16Regular />,
        onSelect: () => void markJunk(contextTargets, availability.junk.value ?? true),
      });
    }
    items.push(
      { type: "separator" },
      {
        id: "create-task",
        label: tt("mail.action.createTask"),
        icon: <TaskListSquareLtr16Regular />,
        onSelect: () => createTask(summary),
      },
      {
        id: "open-window",
        label: tt("mail.action.openWindow"),
        icon: <Open16Regular />,
        onSelect: () => openMessageWindow(summary.id, summary.subject),
      },
      {
        id: "save-as",
        label: tt("mail.action.saveAs"),
        icon: <Save16Regular />,
        onSelect: () => void saveAsEml(summary),
      },
      {
        id: "print",
        label: tt("mail.action.print"),
        icon: <Print16Regular />,
        onSelect: () => openMessageWindow(summary.id, summary.subject, true),
      },
    );
    return items;
  }, [
    archiveMessages,
    availabilityFor,
    cancelOutbox,
    compose,
    contextMenu,
    contextTargets,
    createTask,
    deleteMessages,
    deleteOutbox,
    folderChoices,
    keepLocalDraft,
    markJunk,
    moveMessages,
    reply,
    restoreMessages,
    retryOutbox,
    saveAsEml,
    setFlagged,
    setSeen,
    summaryById,
    tt,
  ]);

  const hoverActionButtons = useCallback(
    (summary: MessageSummary) => {
      const actions: Array<{
        key: string;
        label: string;
        icon: JSX.Element;
        run: () => void;
      }> = [];
      const availability = availabilityFor([summary]);
      if (isOutboxMessageId(summary.id)) {
        if (availability.retry.visible) {
          actions.push({
            key: "outbox-retry",
            label: tt("mail.outbox.retry"),
            icon: <ArrowSync16Regular />,
            run: () => void retryOutbox(summary.id),
          });
        }
        if (availability.cancel.visible) {
          actions.push({
            key: "outbox-cancel",
            label: tt("mail.outbox.cancel"),
            icon: <DocumentEdit16Regular />,
            run: () => void cancelOutbox(summary),
          });
        }
        actions.push({
          key: "outbox-delete",
          label: tt(availability.delete.labelKey),
          icon: <Delete16Regular />,
          run: () => void deleteOutbox(summary),
        });
        return actions;
      }
      if (availability.archive.visible) {
        actions.push({
          key: "archive",
          label: tt("mail.action.archive"),
          icon: <Archive16Regular />,
          run: () => void archiveMessages([summary.id]),
        });
      }
      if (availability.restore.visible) {
        actions.push({
          key: "restore",
          label: tt("mail.action.moveToInbox"),
          icon: <MailInbox16Regular />,
          run: () => void restoreMessages([summary.id]),
        });
      }
      actions.push({
        key: "delete",
        label: tt(availability.delete.labelKey),
        icon: <Delete16Regular />,
        run: () => void deleteMessages([summary.id]),
      });
      if (availability.flag.visible) {
        actions.push({
          key: "flag",
          label: tt(availability.flag.labelKey),
          icon: <Flag16Regular />,
          run: () => setFlagged([summary.id], availability.flag.value ?? true),
        });
      }
      return actions;
    },
    [
      archiveMessages,
      availabilityFor,
      cancelOutbox,
      deleteMessages,
      deleteOutbox,
      restoreMessages,
      retryOutbox,
      setFlagged,
      tt,
    ],
  );

  const hoverMenuEntries = useMemo<MenuEntry[]>(() => {
    if (!hoverMenu) return [];
    if (!availabilityFor([hoverMenu.summary]).move.visible) return [];
    return moveTargetsFor(folderChoices, [hoverMenu.summary]).map((choice) => ({
      id: `hover-move-${choice.folder.id}`,
      label: `${" ".repeat(choice.depth * 2)}${choice.folder.name || tt(folderRoleKey(choice.folder.role))}`,
      icon: <Archive16Regular />,
      onSelect: () => void moveMessages([hoverMenu.summary.id], choice.folder.id),
    }));
  }, [availabilityFor, folderChoices, hoverMenu, moveMessages, tt]);

  const clearSearch = useCallback(() => {
    setSearchInput("");
    setSearchText("");
    setAdvanced({
      from: "",
      to: "",
      subject: "",
      hasAttachment: false,
      unread: false,
      flagged: false,
      dateFrom: null,
      dateTo: null,
      includeServer: false,
    });
    setFilter("all");
  }, []);

  // The bulk row is always on screen (except in the outbox view): hiding it
  // until something was selected made "select all" undiscoverable, and the
  // actions are cheap no-ops when the selection is empty.

  // Every row currently in the list is selected, which turns the toggle into
  // "deselect all". Selection can also hold ids that are no longer listed (a
  // filter or search change), hence the per-id check rather than a length
  // comparison — and a Set, because the list can hold thousands of rows.
  const selectedIdSet = useMemo(() => new Set(selected.ids), [selected.ids]);
  const allListedSelected =
    orderedIds.length > 0 && orderedIds.every((id) => selectedIdSet.has(id));

  const title = searchText
    ? tt("mail.list.searchTitle")
    : folderTitle(folder, unifiedRole, tt);
  const subtitle = searchText
    ? tt("mail.list.searchSubtitle", {
        count: list.data?.pages[0]?.total ?? summaries.length,
      })
    : unifiedRole
      ? tt("mail.list.unifiedSubtitle")
      : folder
        ? accountById.get(folder.accountId)?.displayName ?? ""
        : "";

  // One quiet line saying how the search was produced (or that it is still
  // running), so a short or empty list is never read as "no matches".
  const coverageNotice = searchText
    ? list.isFetching && !list.isFetchingNextPage && scope?.kind === "search" && scope.query.includeServer
      ? { key: "mail.search.coverage.searching" }
      : searchCoverageNotice(list.data?.pages[0]?.coverage)
    : null;

  const emptyCopy = emptyStateCopy({
    searching: Boolean(searchText),
    filter,
    role: folder?.role ?? unifiedRole,
  });
  const emptyState = (
    <EmptyState
      icon={searchText ? <Search16Regular /> : <Mail16Regular />}
      title={tt(emptyCopy.titleKey)}
      description={tt(emptyCopy.descriptionKey)}
      actions={
        emptyCopy.clearFilter ? (
          <Button size="small" onClick={() => setFilter("all")}>
            {tt("mail.filter.all")}
          </Button>
        ) : searchText ? (
          <Button size="small" onClick={clearSearch}>
            {tt("mail.list.clearSearch")}
          </Button>
        ) : undefined
      }
    />
  );

  const filterItems: MenuEntry[] = useMemo(
    () =>
      (
        [
          ["all", "mail.filter.all"],
          ["unread", "mail.filter.unread"],
          ["flagged", "mail.filter.flagged"],
          ["attachments", "mail.filter.attachments"],
          ["mentionsMe", "mail.filter.mentionsMe"],
        ] as Array<[MailFilter, string]>
      ).map(([value, key]) => ({
        id: `filter-${value}`,
        label: tt(key),
        checked: filter === value,
        onSelect: () => setFilter(value),
      })),
    [filter, tt],
  );

  return (
    <section className={styles.listPane} aria-label={tt("mail.list.title")}>
      <header className={styles.listHeader}>
        <div className={styles.listTitleRow}>
          <div className={styles.listTitles}>
            <h2 className={styles.listTitle}>{title}</h2>
            {subtitle ? <span className={styles.listSubtitle}>{subtitle}</span> : null}
          </div>
          <div className={styles.listHeaderActions}>
            {outboxView ? (
              <Button
                size="small"
                appearance="subtle"
                icon={<ArrowSync16Regular />}
                onClick={() => void retryAllOutbox()}
                disabled={summaries.length === 0}
              >
                {tt("mail.outbox.retryAll")}
              </Button>
            ) : (
              <>
                {/* Renders null while mail is healthy, so the controls never
                    shift; this answers "is mail syncing/failing?", whereas the
                    button below only triggers a manual sync. Scoped to the
                    accounts this view covers: a background failure on another
                    account is not this folder's problem. */}
                <ModuleSyncStatus module="mail" accountIds={subscriptionAccounts} />
                {/* No Tooltip wrapper here: IconButton already renders one from
                    `label`, so wrapping it produced two bubbles for one button. */}
                <IconButton
                  icon={<ArrowSync16Regular />}
                  label={tt("mail.list.sync")}
                  size="small"
                  onClick={() => void syncNow()}
                  busy={syncing || syncBusy}
                  disabled={syncAccountIds.length === 0}
                />
                <Tooltip content={tt("mail.list.conversation")}>
                  <ToggleButton
                    pressed={conversation}
                    onPressedChange={setConversation}
                    icon={<ChatMultiple16Regular />}
                    size="small"
                    aria-label={tt("mail.list.conversation")}
                  />
                </Tooltip>
                <Tooltip content={tt("mail.list.selectionMode")}>
                  <ToggleButton
                    pressed={selectionMode}
                    onPressedChange={(pressed) => {
                      setSelectionMode(pressed);
                      dispatchSelection({ type: "clear" });
                    }}
                    icon={<CheckboxChecked16Regular />}
                    size="small"
                    aria-label={tt("mail.list.selectionMode")}
                  />
                </Tooltip>
                <MenuButton
                  label={tt("mail.list.filter")}
                  icon={<Options16Regular />}
                  items={filterItems}
                  appearance="subtle"
                  size="small"
                />
              </>
            )}
          </div>
        </div>

        <div className={styles.searchRow}>
          <SearchBox
            ref={searchRef}
            value={searchInput}
            onChange={setSearchInput}
            placeholder={tt("mail.list.searchPlaceholder")}
            shortcut={formatShortcut("Mod+E")}
          />
          <IconButton
            icon={<Options16Regular />}
            label={tt("mail.list.advanced")}
            size="small"
            selected={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
          />
        </div>
        {advancedOpen ? (
          <div className={styles.advancedPanel}>
            <div className={styles.advancedGrid}>
              <Input
                size="small"
                label={tt("mail.list.from")}
                value={advanced.from}
                onChange={(event) =>
                  setAdvanced((value) => ({ ...value, from: event.target.value }))
                }
              />
              <Input
                size="small"
                label={tt("mail.list.to")}
                value={advanced.to}
                onChange={(event) =>
                  setAdvanced((value) => ({ ...value, to: event.target.value }))
                }
              />
              <Input
                size="small"
                label={tt("mail.list.subject")}
                value={advanced.subject}
                onChange={(event) =>
                  setAdvanced((value) => ({ ...value, subject: event.target.value }))
                }
              />
              <DatePicker
                label={tt("mail.list.dateFrom")}
                value={advanced.dateFrom}
                onChange={(value) => setAdvanced((current) => ({ ...current, dateFrom: value }))}
              />
              <DatePicker
                label={tt("mail.list.dateTo")}
                value={advanced.dateTo}
                onChange={(value) => setAdvanced((current) => ({ ...current, dateTo: value }))}
              />
            </div>
            <div className={styles.advancedChecks}>
              <Checkbox
                label={tt("mail.list.hasAttachment")}
                checked={advanced.hasAttachment}
                onChange={(event) =>
                  setAdvanced((value) => ({ ...value, hasAttachment: event.target.checked }))
                }
              />
              <Checkbox
                label={tt("mail.list.unreadOnly")}
                checked={advanced.unread}
                onChange={(event) =>
                  setAdvanced((value) => ({ ...value, unread: event.target.checked }))
                }
              />
              <Checkbox
                label={tt("mail.list.flaggedOnly")}
                checked={advanced.flagged}
                onChange={(event) =>
                  setAdvanced((value) => ({ ...value, flagged: event.target.checked }))
                }
              />
              <Switch
                label={tt("mail.list.includeServer")}
                checked={advanced.includeServer}
                onChange={(checked) =>
                  setAdvanced((value) => ({ ...value, includeServer: checked }))
                }
              />
            </div>
            <div className={styles.advancedActions}>
              <Button size="small" appearance="subtle" onClick={clearSearch}>
                {tt("mail.list.clearFilters")}
              </Button>
              <Button size="small" appearance="primary" onClick={() => setAdvancedOpen(false)}>
                {tt("common.done")}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Command row sits directly above the list: the actions belong to the
            rows below, not to the folder title or the search field. */}
        {outboxView ? null : (
          <BulkBar
            ariaLabel={tt("mail.list.batchBar")}
            selectedCount={selected.ids.length}
            leading={
              /* Same control and the same pressed look as the header's selection
                 toggle: one icon, state shown by the button being pressed. */
              <Tooltip
                content={
                  allListedSelected ? tt("mail.list.selectNone") : tt("mail.list.selectAll")
                }
              >
                <ToggleButton
                  pressed={allListedSelected}
                  onPressedChange={() =>
                    dispatchSelection(
                      allListedSelected
                        ? { type: "clear" }
                        : { type: "replace", ids: orderedIds },
                    )
                  }
                  icon={<SelectAllOn16Regular />}
                  size="small"
                  aria-label={tt("mail.list.selectAll")}
                  disabled={orderedIds.length === 0}
                />
              </Tooltip>
            }
          >
            {bulkActions.archive.visible ? (
              <IconButton
                icon={<Archive16Regular />}
                label={tt("mail.action.archive")}
                size="small"
                disabled={bulkActions.archive.disabled}
                onClick={() => void runBulk(() => archiveMessages(bulkTargets))}
              />
            ) : null}
            {bulkActions.restore.visible ? (
              <IconButton
                icon={<MailInbox16Regular />}
                label={tt("mail.action.moveToInbox")}
                size="small"
                disabled={bulkActions.restore.disabled}
                onClick={() => void runBulk(() => restoreMessages(bulkTargets))}
              />
            ) : null}
            <IconButton
              icon={<Delete16Regular />}
              label={tt(bulkActions.delete.labelKey)}
              size="small"
              disabled={bulkActions.delete.disabled}
              onClick={() => void runBulk(() => deleteMessages(bulkTargets))}
            />
            {bulkActions.markRead.visible ? (
              <IconButton
                icon={<MailRead16Regular />}
                label={tt("mail.action.markRead")}
                size="small"
                disabled={bulkActions.markRead.disabled}
                onClick={() => void runBulk(() => setSeen(bulkTargets, true))}
              />
            ) : null}
            {bulkActions.markUnread.visible ? (
              <IconButton
                icon={<MailUnread16Regular />}
                label={tt("mail.action.markUnread")}
                size="small"
                disabled={bulkActions.markUnread.disabled}
                onClick={() => void runBulk(() => setSeen(bulkTargets, false))}
              />
            ) : null}
            {bulkActions.flag.visible ? (
              <IconButton
                icon={<Flag16Regular />}
                label={tt(bulkActions.flag.labelKey)}
                size="small"
                disabled={bulkActions.flag.disabled}
                onClick={() =>
                  void runBulk(() => setFlagged(bulkTargets, bulkActions.flag.value ?? true))
                }
              />
            ) : null}
            <MenuButton
              label={tt("mail.action.move")}
              icon={<ArrowMove20Regular />}
              items={moveMenuEntries}
              appearance="subtle"
              size="small"
              disabled={bulkActions.move.disabled || moveMenuEntries.length === 0}
            />
          </BulkBar>
        )}
      </header>

      {coverageNotice ? (
        <div className={styles.coverageNote} role="status">
          {tt(coverageNotice.key, coverageNotice.params)}
        </div>
      ) : null}

      <div className={styles.listBody} ref={listWrapRef}>
        {list.isLoading ? (
          <div className={styles.listLoading}>
            <Spinner size="medium" />
          </div>
        ) : list.isError ? (
          <EmptyState
            icon={<Mail16Regular />}
            title={tt("mail.list.errorTitle")}
            description={errorText(list.error)}
            actions={
              <Button size="small" onClick={() => void list.refetch()}>
                {tt("common.retry")}
              </Button>
            }
          />
        ) : (
          <VirtualList
            items={rows}
            estimateSize={ROW_ESTIMATE}
            getKey={(row) => row.key}
            handleRef={listHandleRef}
            onEndReached={() => {
              if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
            }}
            emptyState={emptyState}
            ariaLabel={tt("mail.list.title")}
            role="listbox"
            // The rows themselves are the options; a listitem wrapper between
            // the listbox and its options is an invalid ARIA tree, so the
            // wrapper is presentational (date headers carry no role either).
            itemRole="presentation"
            renderItem={(row: MessageRow) => {
              if (row.kind === "header") {
                return (
                  <div className={styles.dateHeader}>
                    <span>{tt(groupLabelKey(row.group))}</span>
                    <span className={styles.dateHeaderCount}>{row.count}</span>
                  </div>
                );
              }
              const summary = row.summary;
              const isSelected = selected.ids.includes(summary.id);
              const isCurrent = summary.id === messageId;
              const account = accountById.get(summary.accountId);
              const showAccountStripe = unifiedRole !== null;
              const expanded = expandedThreads.has(summary.threadId);
              const threadToggleLabel = expanded
                ? tt("mail.list.threadCollapse")
                : tt("mail.list.threadExpand", { count: summary.threadCount });
              const hoverActions = hoverActionButtons(summary);
              const outboxItem = isOutboxMessageId(summary.id);
              const outboxStatus = outboxItem ? parseOutboxStatus(summary.preview) : null;
              const unread = unreadIndicator({
                role: listRole,
                summary,
                isOutbox: outboxItem,
              });
              const swipe = resolveSwipeActions(actionInputFor(summary));
              const handleSwipe = (action: SwipeAction) => {
                if (outboxItem) {
                  // Only discard makes sense for a queued message.
                  if (action === "delete") void deleteOutbox(summary);
                  return;
                }
                switch (action) {
                  case "archive":
                    if (availabilityFor([summary]).archive.visible) {
                      void archiveMessages([summary.id]);
                    }
                    break;
                  case "restore":
                    void restoreMessages([summary.id]);
                    break;
                  case "delete":
                    void deleteMessages([summary.id]);
                    break;
                  case "flag":
                    setFlagged([summary.id], !summary.flagged);
                    break;
                  case "read":
                    setSeen([summary.id], !summary.seen);
                    break;
                  default:
                    break;
                }
              };
              return (
                <div className={styles.messageRowWrap}>
                  <SwipeableRow
                    swipeLeft={swipeDescriptor(swipe.left)}
                    swipeRight={swipeDescriptor(swipe.right)}
                    onAction={handleSwipe}
                    disabled={selectionMode}
                  >
                  <div
                    data-message-id={summary.id}
                    className={[
                      styles.messageRow,
                      isSelected ? styles.messageRowSelected : "",
                      isCurrent ? styles.messageRowCurrent : "",
                      unread.unread ? styles.messageRowUnread : "",
                      outboxItem ? styles.messageRowOutbox : "",
                      outboxStatus?.state === "failed" ? styles.messageRowOutboxFailed : "",
                      hoverActions.length > 0 ? styles.messageRowHasActions : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={ROW_STYLE}
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={(event) => handleSelect(summary, event)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "ContextMenu" ||
                        (event.shiftKey && event.key === "F10")
                      ) {
                        event.preventDefault();
                        if (!selected.ids.includes(summary.id)) {
                          dispatchSelection({ type: "replace", ids: [summary.id] });
                          setActive(summary.id);
                        }
                        const rect = event.currentTarget.getBoundingClientRect();
                        setContextMenu({
                          summary,
                          point: { x: rect.left + 24, y: rect.bottom },
                        });
                      }
                    }}
                    onDoubleClick={() => {
                      if (summary.isDraft) void compose.openDraft(summary.id);
                      else openMessageWindow(summary.id, summary.subject);
                    }}
                    onContextMenu={(event) => openContextMenu(summary, event)}
                  >
                    {showAccountStripe && account ? (
                      <span
                        className={styles.accountStripe}
                        style={{ background: account.color }}
                        aria-hidden="true"
                      />
                    ) : null}
                    {selectionMode ? (
                      <span className={styles.rowCheckbox} onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={isSelected}
                          onChange={() => dispatchSelection({ type: "toggle", id: summary.id })}
                          aria-label={tt("mail.list.selectMessage", { subject: summary.subject || tt("mail.list.noSubject") })}
                        />
                        {unread.dot ? (
                          <>
                            <span className={styles.unreadBadge} aria-hidden="true" />
                            <span className="sr-only">{tt("mail.list.unread")}</span>
                          </>
                        ) : null}
                      </span>
                    ) : (
                      <span className={styles.rowAvatarWrap}>
                        <Avatar
                          className={styles.rowAvatar}
                          name={summary.from?.name}
                          email={summary.from?.email}
                          size={32}
                        />
                        {unread.dot ? (
                          <>
                            <span className={styles.unreadBadge} aria-hidden="true" />
                            <span className="sr-only">{tt("mail.list.unread")}</span>
                          </>
                        ) : null}
                      </span>
                    )}

                    <div className={styles.rowBody}>
                      <div className={styles.rowTop}>
                        <span className={styles.rowSender}>{senderName(summary)}</span>
                        {summary.importance === "high" ? (
                          <span className={styles.rowIconImportant} title={tt("mail.list.importanceHigh")}>
                            <Important16Regular />
                          </span>
                        ) : null}
                        {summary.hasAttachments ? (
                          <span className={styles.rowIcon} title={tt("mail.list.hasAttachments")}>
                            <Attach16Regular />
                          </span>
                        ) : null}
                        {summary.answered ? (
                          <span className={styles.rowIcon} title={tt("mail.list.answered")}>
                            <ArrowReply16Regular />
                          </span>
                        ) : null}
                        {summary.forwarded ? (
                          <span className={styles.rowIcon} title={tt("mail.list.forwarded")}>
                            <ArrowForward16Regular />
                          </span>
                        ) : null}
                        {summary.isDraft ? (
                          <span className={styles.rowIcon} title={tt("mail.list.draft")}>
                            <DocumentEdit16Regular />
                          </span>
                        ) : null}
                        {summary.draftSyncState === "pendingConfirmation" ? (
                          <span
                            className={styles.draftSyncPending}
                            title={tt("mail.list.draftSyncPendingHint")}
                          >
                            <Warning16Regular />
                            <span>{tt("mail.list.draftSyncPending")}</span>
                          </span>
                        ) : summary.draftSyncState === "localOnly" ? (
                          <span
                            className={styles.draftSyncLocalOnly}
                            title={tt("mail.list.draftSyncLocalOnlyHint")}
                          >
                            {tt("mail.list.draftSyncLocalOnly")}
                          </span>
                        ) : null}
                        {summary.flagged ? (
                          <span className={styles.rowIconFlag} title={tt("mail.action.flag")}>
                            <Flag16Regular />
                          </span>
                        ) : null}
                        {summary.threadCount > 1 ? (
                          <Tooltip content={threadToggleLabel}>
                            <button
                              type="button"
                              className={[
                                styles.threadBadge,
                                expanded ? styles.threadBadgeOpen : "",
                                summary.threadUnread > 0 ? styles.threadBadgeUnread : "",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              aria-label={threadToggleLabel}
                              aria-expanded={expanded}
                              onClick={(event) => {
                                event.stopPropagation();
                                setExpandedThreads((previous) => {
                                  const next = new Set(previous);
                                  if (next.has(summary.threadId)) next.delete(summary.threadId);
                                  else next.add(summary.threadId);
                                  return next;
                                });
                              }}
                            >
                              <ChatMultiple16Regular />
                              {summary.threadCount}
                            </button>
                          </Tooltip>
                        ) : null}
                        <span className={styles.rowSpacer} />
                        <span className={styles.rowDate}>{formatListDate(summary.date)}</span>
                      </div>
                      <div className={styles.rowSubject}>
                        {summary.subject || tt("mail.list.noSubject")}
                      </div>
                      {outboxItem ? (
                        <div
                          className={[
                            styles.rowOutboxStatus,
                            outboxStatus?.state === "failed" ? styles.rowOutboxStatusFailed : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <span className={styles.rowOutboxIcon} aria-hidden="true">
                            {outboxStatus?.state === "failed" ? (
                              <Warning16Regular />
                            ) : (
                              <Send16Regular />
                            )}
                          </span>
                          <Tooltip
                            content={outboxStatus?.error ?? ""}
                            disabled={!outboxStatus?.error}
                            placement="bottom-start"
                            delay={300}
                          >
                            <span className={styles.rowOutboxLabel}>
                              {tt(
                                outboxStatusKey(outboxStatus?.state ?? "pending"),
                              )}
                            </span>
                          </Tooltip>
                          {outboxStatus?.error ? (
                            <span className={styles.rowOutboxError}>{outboxStatus.error}</span>
                          ) : null}
                        </div>
                      ) : summary.preview ? (
                        <div className={styles.rowPreview} style={{ WebkitLineClamp: 1 }}>
                          {summary.preview}
                        </div>
                      ) : null}
                    </div>

                    {hoverActions.length > 0 ? (
                      <div
                        className={styles.rowHoverActions}
                        onClick={(event) => event.stopPropagation()}
                      >
                        {hoverActions.slice(0, 4).map((action) => (
                          <IconButton
                            key={action.key}
                            icon={action.icon}
                            label={action.label}
                            size="small"
                            appearance="subtle"
                            onClick={action.run}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                  </SwipeableRow>

                  {expanded ? (
                    <ThreadMembers
                      accountId={summary.accountId}
                      threadId={summary.threadId}
                      selectedId={messageId}
                      onSelect={(member) => {
                        dispatchSelection({ type: "replace", ids: [member.id] });
                        setActive(member.id);
                        closeInlineCompose();
                      }}
                    />
                  ) : null}
                </div>
              );
            }}
          />
        )}
      </div>

      {list.isFetchingNextPage ? (
        <div className={styles.listFooter} role="status">
          <Spinner size="tiny" /> {tt("common.loading")}
        </div>
      ) : null}

      {canLoadOlder &&
      !list.isLoading &&
      !list.isError &&
      !list.hasNextPage &&
      !list.isFetchingNextPage ? (
        <div className={styles.listFooter} role="status">
          {olderState?.busy ? (
            <>
              <Spinner size="tiny" /> {tt("mail.list.loadOlder")}
            </>
          ) : olderState?.exhausted ? (
            tt("mail.list.noOlder")
          ) : (
            <Button size="small" appearance="subtle" onClick={() => void loadOlder()}>
              {tt("mail.list.loadOlder")}
            </Button>
          )}
        </div>
      ) : null}

      <Menu
        open={contextMenu !== null}
        onClose={() => setContextMenu(null)}
        items={contextMenuItems}
        point={contextMenu?.point ?? null}
        ariaLabel={tt("mail.list.messageMenu")}
      />

      <Menu
        open={hoverMenu !== null}
        onClose={() => setHoverMenu(null)}
        items={hoverMenuEntries}
        point={hoverMenu?.point ?? null}
        ariaLabel={tt("mail.action.move")}
      />
    </section>
  );
}
