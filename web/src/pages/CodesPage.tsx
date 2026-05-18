import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code,
  Play,
  Plus,
  Trash2,
  X,
  XCircle,
  RotateCcw,
  Loader2,
} from "lucide-react";
import { Badge } from "@nous-research/ui/ui/components/badge";
import { Button } from "@nous-research/ui/ui/components/button";
import { Spinner } from "@nous-research/ui/ui/components/spinner";
import { H2 } from "@/components/NouiTypography";
import { api } from "@/lib/api";
import type { CodeTask } from "@/lib/api";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { useToast } from "@/hooks/useToast";
import { useConfirmDelete } from "@/hooks/useConfirmDelete";
import { useModalBehavior } from "@/hooks/useModalBehavior";
import { Toast } from "@/components/Toast";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n";
import { usePageHeader } from "@/contexts/usePageHeader";
import { PluginSlot } from "@/plugins";
import { useNavigate } from "react-router-dom";

// ── helpers ──────────────────────────────────────────────────────────

function formatTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString();
}

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) + "…" : value;
}

const STATUS_STYLE: Record<
  string,
  { label: string; tone: "success" | "warning" | "secondary" | "destructive" }
> = {
  pending: { label: "Pending", tone: "warning" },
  in_progress: { label: "Running", tone: "secondary" },
  completed: { label: "Done", tone: "success" },
  cancelled: { label: "Cancelled", tone: "destructive" },
};

const STATUS_ICON: Record<string, typeof CheckCircle2> = {
  completed: CheckCircle2,
  cancelled: XCircle,
  in_progress: Loader2,
  pending: RotateCcw,
};

// ── page ─────────────────────────────────────────────────────────────

export default function CodesPage() {
  const [tasks, setTasks] = useState<CodeTask[]>([]);
  const [loading, setLoading] = useState(true);
  const { toast, showToast } = useToast();
  const { t } = useI18n();
  const { setEnd } = usePageHeader();
  const navigate = useNavigate();

  // Create modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const closeCreateModal = useCallback(() => setCreateModalOpen(false), []);
  const createModalRef = useModalBehavior({
    open: createModalOpen,
    onClose: closeCreateModal,
  });

  // Load
  const loadTasks = useCallback(() => {
    api
      .listCodeTasks()
      .then(setTasks)
      .catch(() => showToast("Failed to load tasks", "error"))
      .finally(() => setLoading(false));
  }, [showToast]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  // Create
  const handleCreate = async () => {
    if (!title.trim()) {
      showToast("Title is required", "error");
      return;
    }
    setCreating(true);
    try {
      await api.createCodeTask({
        title: title.trim(),
        description: description.trim() || undefined,
      });
      showToast("Task created", "success");
      setTitle("");
      setDescription("");
      setCreateModalOpen(false);
      loadTasks();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    } finally {
      setCreating(false);
    }
  };

  // Toggle status
  const toggleStatus = async (task: CodeTask) => {
    const nextStatus =
      task.status === "completed" ? "pending" : "completed";
    try {
      await api.updateCodeTask(task.id, { status: nextStatus });
      loadTasks();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    }
  };

  // Cancel
  const cancelTask = async (task: CodeTask) => {
    try {
      await api.updateCodeTask(task.id, { status: "cancelled" });
      loadTasks();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    }
  };

  // Move up/down
  const moveTask = async (task: CodeTask, direction: -1 | 1) => {
    const ids = tasks.map((t) => t.id);
    const idx = ids.indexOf(task.id);
    if (idx < 0) return;
    const target = idx + direction;
    if (target < 0 || target >= ids.length) return;
    // Swap
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    try {
      await api.reorderCodeTasks(ids);
      loadTasks();
    } catch (e) {
      showToast(`Failed: ${e}`, "error");
    }
  };

  // Delete
  const taskDelete = useConfirmDelete({
    onDelete: useCallback(
      async (id: string) => {
        const task = tasks.find((t) => t.id === id);
        try {
          await api.deleteCodeTask(id);
          showToast(
            `Deleted: "${task ? truncateText(task.title, 30) : id}"`,
            "success",
          );
          loadTasks();
        } catch (e) {
          showToast(`Failed: ${e}`, "error");
          throw e;
        }
      },
      [tasks, loadTasks, showToast],
    ),
  });

  // Run next — navigate to chat with task context
  const runNext = useCallback(() => {
    const pending = tasks.filter((t) => t.status === "pending");
    if (pending.length === 0) return;
    // Navigate to chat — the task context will be picked up on next turn
    navigate("/chat");
    showToast(
      `${pending.length} task(s) pending — ask Hermes to run them`,
      "success",
    );
  }, [navigate, showToast, tasks]);

  // Header button
  useLayoutEffect(() => {
    setEnd(
      <div className="flex items-center gap-2">
        {tasks.filter((t) => t.status === "pending").length > 0 && (
          <Button size="sm" onClick={runNext}>
            <Play className="h-3 w-3" />
            Run next
          </Button>
        )}
        <Button size="sm" onClick={() => setCreateModalOpen(true)}>
          <Plus className="h-3 w-3" />
          {t.common.create}
        </Button>
      </div>,
    );
    return () => {
      setEnd(null);
    };
  }, [setEnd, t.common.create, loading, runNext, tasks]);

  // ── render ──────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Spinner className="text-2xl text-primary" />
      </div>
    );
  }

  const pendingJob = taskDelete.pendingId
    ? tasks.find((t) => t.id === taskDelete.pendingId)
    : null;

  const pendingCount = tasks.filter((t) => t.status === "pending").length;

  return (
    <div className="flex flex-col gap-6">
      <PluginSlot name="codes:top" />
      <Toast toast={toast} />

      <DeleteConfirmDialog
        open={taskDelete.isOpen}
        onCancel={taskDelete.cancel}
        onConfirm={taskDelete.confirm}
        title="Delete task"
        description={
          pendingJob
            ? `"${truncateText(pendingJob.title, 40)}" — this action cannot be undone.`
            : "This action cannot be undone."
        }
        loading={taskDelete.isDeleting}
      />

      {/* Create modal */}
      {createModalOpen && (
        <div
          ref={createModalRef}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-background/85 backdrop-blur-sm p-4"
          onClick={(e) =>
            e.target === e.currentTarget && setCreateModalOpen(false)
          }
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-code-title"
        >
          <div className="relative w-full max-w-lg border border-border bg-card shadow-2xl flex flex-col">
            <Button
              ghost
              size="icon"
              onClick={() => setCreateModalOpen(false)}
              className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
              aria-label="Close"
            >
              <X />
            </Button>

            <header className="p-5 pb-3 border-b border-border">
              <h2
                id="create-code-title"
                className="font-display text-base tracking-wider uppercase"
              >
                New task
              </h2>
            </header>

            <div className="p-5 grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="code-title">Title</Label>
                <Input
                  id="code-title"
                  autoFocus
                  placeholder="What should Hermes do?"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && title.trim()) handleCreate();
                  }}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="code-desc">Description (optional)</Label>
                <textarea
                  id="code-desc"
                  className="flex min-h-[60px] w-full border border-border bg-background/40 px-3 py-2 text-sm font-courier shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground/30 focus-visible:border-foreground/25"
                  placeholder="Additional details or context…"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  onClick={handleCreate}
                  disabled={creating || !title.trim()}
                  prefix={creating ? <Spinner /> : <Plus />}
                >
                  {creating ? "Creating…" : t.common.create}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <H2
          variant="sm"
          className="flex items-center gap-2 text-muted-foreground"
        >
          <Code className="h-4 w-4" />
          Tasks ({tasks.length})
          {pendingCount > 0 && (
            <Badge tone="warning" className="ml-1">
              {pendingCount} pending
            </Badge>
          )}
        </H2>

        {tasks.length === 0 && (
          <Card>
            <CardContent className="py-12 text-center text-sm text-muted-foreground flex flex-col items-center gap-3">
              <Code className="h-8 w-8 opacity-30" />
              <div>No tasks yet.</div>
              <div className="text-xs">
                Add tasks here and Hermes will run them in order.
              </div>
              <Button
                size="sm"
                onClick={() => setCreateModalOpen(true)}
              >
                <Plus className="h-3 w-3" />
                Create first task
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Next pending highlight */}
        {pendingCount > 0 && (
          <Card className="border-primary/30 bg-primary/5">
            <CardContent className="flex items-center gap-3 py-3">
              <Play className="h-4 w-4 text-primary shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="text-xs text-muted-foreground uppercase tracking-wide font-bold">
                  Next up
                </span>
                <p className="text-sm font-medium truncate">
                  {tasks.find((t) => t.status === "pending")?.title ??
                    "—"}
                </p>
              </div>
              <Button size="sm" onClick={runNext}>
                <Play className="h-3 w-3" />
                Run
              </Button>
            </CardContent>
          </Card>
        )}

        {tasks.map((task, idx) => {
          const style = STATUS_STYLE[task.status] ?? STATUS_STYLE.pending;
          const IconComp = STATUS_ICON[task.status] ?? RotateCcw;
          const isFirst = idx === 0;
          const isLast = idx === tasks.length - 1;

          return (
            <Card key={task.id}>
              <CardContent className="flex items-center gap-3 py-3">
                {/* Reorder buttons */}
                <div className="flex flex-col gap-0.5 shrink-0">
                  <Button
                    ghost
                    size="icon"
                    className="h-5 w-5 text-muted-foreground hover:text-foreground"
                    disabled={isFirst}
                    aria-label="Move up"
                    onClick={() => moveTask(task, -1)}
                  >
                    <ChevronUp className="h-3 w-3" />
                  </Button>
                  <Button
                    ghost
                    size="icon"
                    className="h-5 w-5 text-muted-foreground hover:text-foreground"
                    disabled={isLast}
                    aria-label="Move down"
                    onClick={() => moveTask(task, 1)}
                  >
                    <ChevronDown className="h-3 w-3" />
                  </Button>
                </div>

                {/* Toggle complete */}
                <Button
                  ghost
                  size="icon"
                  className="shrink-0"
                  disabled={task.status === "cancelled"}
                  title={
                    task.status === "completed"
                      ? "Mark pending"
                      : "Mark complete"
                  }
                  aria-label={
                    task.status === "completed"
                      ? "Mark pending"
                      : "Mark complete"
                  }
                  onClick={() => toggleStatus(task)}
                >
                  {task.status === "completed" ? (
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  ) : task.status === "in_progress" ? (
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  ) : (
                    <div className="h-4 w-4 rounded-full border-2 border-muted-foreground/40" />
                  )}
                </Button>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span
                      className={`text-sm truncate ${
                        task.status === "completed" ||
                        task.status === "cancelled"
                          ? "line-through text-muted-foreground"
                          : "font-medium"
                      }`}
                    >
                      {task.title}
                    </span>
                    <Badge tone={style.tone}>
                      <IconComp
                        className={`h-3 w-3 inline mr-1 ${
                          task.status === "in_progress" ? "animate-spin" : ""
                        }`}
                      />
                      {style.label}
                    </Badge>
                  </div>

                  {task.description && (
                    <p className="text-xs text-muted-foreground truncate max-w-[400px]">
                      {truncateText(task.description, 100)}
                    </p>
                  )}

                  <div className="flex items-center gap-3 text-[0.68rem] text-muted-foreground mt-1">
                    <span>{formatTime(task.created_at)}</span>
                    {task.completed_at && (
                      <span>Done: {formatTime(task.completed_at)}</span>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-0.5 shrink-0">
                  {(task.status === "pending" ||
                    task.status === "in_progress") && (
                    <Button
                      ghost
                      size="icon"
                      className="text-muted-foreground hover:text-destructive"
                      title="Cancel"
                      aria-label="Cancel task"
                      onClick={() => cancelTask(task)}
                    >
                      <XCircle className="h-4 w-4" />
                    </Button>
                  )}

                  <Button
                    ghost
                    destructive
                    size="icon"
                    title="Delete"
                    aria-label="Delete task"
                    onClick={() => taskDelete.requestDelete(task.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <PluginSlot name="codes:bottom" />
    </div>
  );
}
