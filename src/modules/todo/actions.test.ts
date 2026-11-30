import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskList } from "@/ipc/types";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  setCompleted: vi.fn(),
  setImportance: vi.fn(),
  setMyDay: vi.fn(),
  move: vi.fn(),
  deleteTask: vi.fn(),
  show: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/ipc/api", () => ({
  isIpcError: (error: unknown): error is { code: string; message: string } =>
    typeof error === "object" && error !== null && "code" in error && "message" in error,
  tasks: {
    create: mocks.create,
    setCompleted: mocks.setCompleted,
    setImportance: mocks.setImportance,
    setMyDay: mocks.setMyDay,
    move: mocks.move,
    delete: mocks.deleteTask,
  },
}));

vi.mock("@/components", () => ({
  toast: {
    show: mocks.show,
    success: mocks.success,
    error: mocks.error,
    info: mocks.info,
  },
}));

import { t } from "@/lib/i18n";
import { queryKeys } from "@/lib/queryKeys";
import { queryClient } from "@/lib/queryClient";
import {
  deleteTaskWithUndo,
  moveTaskToList,
  setTaskCompleted,
  setTaskImportance,
  setTaskMyDay,
} from "./actions";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    listId: "list-1",
    accountId: "local",
    title: "Buy milk",
    notes: "",
    status: "completed",
    importance: "normal",
    dueDate: null,
    reminderAt: null,
    recurrence: null,
    myDayDate: null,
    completedAt: "2026-01-01T00:00:00Z",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    steps: [],
    sortOrder: 0,
    linkedMessageId: null,
    ...overrides,
  };
}

function makeList(id: string, isReadOnly: boolean): TaskList {
  return {
    id,
    accountId: "local",
    name: id,
    color: "#0f6cbd",
    isDefault: false,
    isReadOnly,
    wellKnownListName: "none",
    incompleteCount: 0,
    sortOrder: 0,
  };
}

interface UndoToast {
  type?: string;
  title: string;
  actions?: { onClick?: () => void }[];
}

/** Delete a task, then invoke the Undo action of the toast it produced. */
async function deleteThenUndo(task: Task): Promise<void> {
  mocks.deleteTask.mockResolvedValue(undefined);
  await deleteTaskWithUndo(task);
  const calls = mocks.show.mock.calls;
  const options = calls[calls.length - 1]?.[0] as UndoToast | undefined;
  options?.actions?.[0]?.onClick?.();
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
});

describe("read-only action guards", () => {
  it("refuses to delete a task whose list is read-only", async () => {
    queryClient.setQueryData(queryKeys.taskLists(), [makeList("ro", true)]);

    const deleted = await deleteTaskWithUndo(makeTask({ listId: "ro" }));

    expect(deleted).toBe(false);
    expect(mocks.deleteTask).not.toHaveBeenCalled();
    expect(mocks.info).toHaveBeenCalledWith(t("todo.readOnly.blocked"));
  });

  it("refuses to complete a task whose list is read-only", async () => {
    queryClient.setQueryData(queryKeys.taskLists(), [makeList("ro", true)]);

    await setTaskCompleted(makeTask({ listId: "ro", status: "notStarted" }), true);

    expect(mocks.setCompleted).not.toHaveBeenCalled();
    expect(mocks.info).toHaveBeenCalledWith(t("todo.readOnly.blocked"));
  });

  it("refuses to change importance on a read-only list", async () => {
    queryClient.setQueryData(queryKeys.taskLists(), [makeList("ro", true)]);

    await setTaskImportance(makeTask({ listId: "ro" }), "high");

    expect(mocks.setImportance).not.toHaveBeenCalled();
    expect(mocks.info).toHaveBeenCalledWith(t("todo.readOnly.blocked"));
  });

  it("refuses to move a task out of or into a read-only list", async () => {
    queryClient.setQueryData(queryKeys.taskLists(), [
      makeList("ro", true),
      makeList("writable", false),
    ]);
    queryClient.setQueryData(
      queryKeys.task("task-1"),
      makeTask({ id: "task-1", listId: "ro" }),
    );

    const out = await moveTaskToList("task-1", "writable", "writable");
    const into = await moveTaskToList("task-2", "ro", "ro");

    expect(out).toBe(false);
    expect(into).toBe(false);
    expect(mocks.move).not.toHaveBeenCalled();
    expect(mocks.info).toHaveBeenCalledTimes(2);
  });

  it("allows My Day even when the list is read-only", async () => {
    queryClient.setQueryData(queryKeys.taskLists(), [makeList("ro", true)]);
    mocks.setMyDay.mockResolvedValue(makeTask({ listId: "ro", myDayDate: "2026-06-01" }));

    await setTaskMyDay(makeTask({ listId: "ro" }), "2026-06-01");

    expect(mocks.setMyDay).toHaveBeenCalledWith("task-1", "2026-06-01");
    expect(mocks.info).not.toHaveBeenCalled();
  });

  it("still deletes from a writable list", async () => {
    queryClient.setQueryData(queryKeys.taskLists(), [makeList("writable", false)]);
    mocks.deleteTask.mockResolvedValue(undefined);

    const deleted = await deleteTaskWithUndo(makeTask({ listId: "writable" }));

    expect(deleted).toBe(true);
    expect(mocks.deleteTask).toHaveBeenCalledWith("task-1");
    expect(mocks.info).not.toHaveBeenCalled();
  });
});

describe("undo of a completed task", () => {
  it("re-creates the task, completes it and reports a clean restore", async () => {
    const restored = makeTask({ id: "task-2" });
    mocks.create.mockResolvedValue(restored);
    mocks.setCompleted.mockResolvedValue({ ...restored, status: "completed" });

    await deleteThenUndo(makeTask());
    await vi.waitFor(() => expect(mocks.success).toHaveBeenCalled());

    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.setCompleted).toHaveBeenCalledWith("task-2", true);
    expect(mocks.success).toHaveBeenCalledWith(t("todo.toast.restored"), "Buy milk");
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("reports the partial restore and offers a retry when completion fails", async () => {
    const restored = makeTask({ id: "task-2" });
    mocks.create.mockResolvedValue(restored);
    mocks.setCompleted
      .mockRejectedValueOnce(new Error("provider offline"))
      .mockResolvedValueOnce({ ...restored, status: "completed" });

    await deleteThenUndo(makeTask());
    await vi.waitFor(() => expect(mocks.show).toHaveBeenCalledTimes(2));

    const partial = mocks.show.mock.calls[1][0] as UndoToast;
    expect(partial.type).toBe("error");
    expect(partial.title).toBe(
      t("todo.toast.restoredPartial", { title: "Buy milk" }),
    );
    expect(partial.actions).toHaveLength(1);
    // The task is back, so a plain success toast would be a lie.
    expect(mocks.success).not.toHaveBeenCalled();

    partial.actions?.[0]?.onClick?.();
    await vi.waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1));

    expect(mocks.setCompleted).toHaveBeenCalledTimes(2);
    expect(mocks.success).toHaveBeenCalledWith(t("todo.toast.restored"), "Buy milk");
  });
});
