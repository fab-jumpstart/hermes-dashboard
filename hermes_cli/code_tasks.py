"""Task queue for sequential agent execution ("Codes" feature).

Stores tasks in ~/.hermes/code_tasks.json — a simple JSON array.
Each task has: id, title, description, status, created_at, completed_at,
session_id, result.
"""

from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

TASKS_FILE = Path.home() / ".hermes" / "code_tasks.json"

ALLOWED_STATUSES = {"pending", "in_progress", "completed", "cancelled"}
ALLOWED_UPDATE_FIELDS = {
    "title",
    "description",
    "status",
    "completed_at",
    "session_id",
    "result",
}


def _load() -> list[dict]:
    """Load all tasks from the JSON file. Returns empty list if file doesn't exist."""
    if not TASKS_FILE.exists():
        return []
    try:
        data = json.loads(TASKS_FILE.read_text())
        if not isinstance(data, list):
            return []
        return data
    except (json.JSONDecodeError, OSError):
        return []


def _save(tasks: list[dict]) -> None:
    """Save tasks to the JSON file, creating parent dirs if needed."""
    TASKS_FILE.parent.mkdir(parents=True, exist_ok=True)
    TASKS_FILE.write_text(json.dumps(tasks, indent=2, ensure_ascii=False))


def list_tasks(status: Optional[str] = None) -> list[dict]:
    """List all tasks, optionally filtered by status.

    Returns tasks sorted by created_at (oldest first).
    """
    tasks = _load()
    if status:
        if status not in ALLOWED_STATUSES:
            raise ValueError(
                f"Invalid status '{status}'. Must be one of: {ALLOWED_STATUSES}"
            )
        tasks = [t for t in tasks if t.get("status") == status]
    # Sort by created_at ascending (oldest first = FIFO queue)
    return sorted(tasks, key=lambda t: t.get("created_at", ""))


def get_task(task_id: str) -> Optional[dict]:
    """Get a single task by ID, or None if not found."""
    for t in _load():
        if t.get("id") == task_id:
            return t
    return None


def create_task(title: str, description: str = "") -> dict:
    """Create a new task in 'pending' status and return it."""
    now = datetime.now(timezone.utc).isoformat()
    task = {
        "id": uuid.uuid4().hex[:12],
        "title": title.strip(),
        "description": description.strip(),
        "status": "pending",
        "created_at": now,
        "completed_at": None,
        "session_id": None,
        "result": None,
    }
    tasks = _load()
    tasks.append(task)
    _save(tasks)
    return task


def update_task(task_id: str, updates: dict) -> Optional[dict]:
    """Update a task's fields. Only allowed fields are accepted.

    When status changes to 'completed' or 'cancelled', completed_at is
    auto-set to now unless the caller explicitly provides it.
    """
    tasks = _load()
    for t in tasks:
        if t.get("id") == task_id:
            for k, v in updates.items():
                if k not in ALLOWED_UPDATE_FIELDS:
                    continue
                t[k] = v

            # Auto-set completed_at on terminal status transitions
            if t.get("status") in ("completed", "cancelled"):
                if not t.get("completed_at"):
                    t["completed_at"] = datetime.now(timezone.utc).isoformat()
            elif t.get("status") in ("pending", "in_progress"):
                t["completed_at"] = None

            _save(tasks)
            return t
    return None


def delete_task(task_id: str) -> bool:
    """Delete a task by ID. Returns True if deleted, False if not found."""
    tasks = _load()
    new_tasks = [t for t in tasks if t.get("id") != task_id]
    if len(new_tasks) == len(tasks):
        return False
    _save(new_tasks)
    return True


def get_next_pending() -> Optional[dict]:
    """Return the oldest pending task, or None if the queue is empty."""
    pending = list_tasks(status="pending")
    return pending[0] if pending else None


def reorder_tasks(task_ids: list[str]) -> list[dict]:
    """Reorder tasks: the given task_ids become the top of the list (in the
    order provided), followed by all remaining tasks in their original order.

    Tasks not found in task_ids are silently preserved in their original
    position below the reordered block.
    """
    tasks = _load()
    by_id: dict[str, dict] = {t["id"]: t for t in tasks}

    ordered: list[dict] = []
    seen: set[str] = set()
    for tid in task_ids:
        if tid in by_id:
            ordered.append(by_id[tid])
            seen.add(tid)

    for t in tasks:
        if t["id"] not in seen:
            ordered.append(t)

    _save(ordered)
    return ordered
