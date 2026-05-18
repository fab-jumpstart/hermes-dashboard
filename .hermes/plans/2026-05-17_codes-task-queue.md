# Codes — Fila de Tasks para Execução Sequencial

> **Para Hermes:** Use subagent-driven-development para implementar este plano task a task.

**Objetivo:** Adicionar ao dashboard uma página "Codes" onde o Fabiano gerencia uma fila de tarefas que eu (Hermes) executo sequencialmente quando solicitado.

**Arquitetura:** Backend Python (FastAPI) com armazenamento JSON + endpoints REST. Frontend React/TypeScript com página nova, rota e item de menu lateral. Integração via ferramenta `terminal` para disparar o agente em cada task.

**Tech Stack:** Python 3.11+, FastAPI, React 19 + TypeScript + Tailwind CSS v4, JSON file storage

---

## Estrutura de Arquivos

| Ação | Arquivo |
|------|---------|
| CRIAR | `hermes_cli/code_tasks.py` — módulo de armazenamento/gerenciamento das tasks |
| MODIFICAR | `hermes_cli/web_server.py` — adicionar endpoints `/api/codes/*` |
| CRIAR | `web/src/pages/CodesPage.tsx` — página de gerenciamento das tasks |
| MODIFICAR | `web/src/App.tsx` — adicionar rota `/codes` e item de menu |
| MODIFICAR | `web/src/i18n/types.ts` — adicionar tipos de tradução `codes` |
| MODIFICAR | `web/src/i18n/translations/*.ts` — traduções EN e PT (todos os locales com fallback EN) |

---

## Task 1: Criar módulo de armazenamento `hermes_cli/code_tasks.py`

**Objetivo:** Módulo Python que gerencia tasks em arquivo JSON

**Arquivo:** `hermes_cli/code_tasks.py` (CRIAR)

```python
"""Task queue for sequential agent execution ("Codes" feature)."""
from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

TASKS_FILE = Path.home() / ".hermes" / "code_tasks.json"


def _load() -> list[dict]:
    if not TASKS_FILE.exists():
        return []
    try:
        return json.loads(TASKS_FILE.read_text())
    except (json.JSONDecodeError, OSError):
        return []


def _save(tasks: list[dict]) -> None:
    TASKS_FILE.parent.mkdir(parents=True, exist_ok=True)
    TASKS_FILE.write_text(json.dumps(tasks, indent=2, ensure_ascii=False))


def list_tasks(status: Optional[str] = None) -> list[dict]:
    tasks = _load()
    if status:
        tasks = [t for t in tasks if t.get("status") == status]
    return sorted(tasks, key=lambda t: t.get("created_at", ""))


def get_task(task_id: str) -> Optional[dict]:
    tasks = _load()
    for t in tasks:
        if t.get("id") == task_id:
            return t
    return None


def create_task(title: str, description: str = "") -> dict:
    task = {
        "id": uuid.uuid4().hex[:12],
        "title": title.strip(),
        "description": description.strip(),
        "status": "pending",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "completed_at": None,
        "session_id": None,
        "result": None,
    }
    tasks = _load()
    tasks.append(task)
    _save(tasks)
    return task


def update_task(task_id: str, updates: dict) -> Optional[dict]:
    tasks = _load()
    for t in tasks:
        if t.get("id") == task_id:
            allowed = {"title", "description", "status", "completed_at", "session_id", "result"}
            for k, v in updates.items():
                if k in allowed:
                    t[k] = v
            _save(tasks)
            return t
    return None


def delete_task(task_id: str) -> bool:
    tasks = _load()
    new_tasks = [t for t in tasks if t.get("id") != task_id]
    if len(new_tasks) == len(tasks):
        return False
    _save(new_tasks)
    return True


def get_next_pending() -> Optional[dict]:
    """Return the oldest pending task, or None if queue is empty."""
    pending = list_tasks(status="pending")
    return pending[0] if pending else None


def reorder_tasks(task_ids: list[str]) -> list[dict]:
    """Reordenar tasks: as tasks em task_ids viram as primeiras (na ordem dada),
    o resto mantém ordem original abaixo delas."""
    tasks = _load()
    by_id = {t["id"]: t for t in tasks}
    ordered = []
    seen = set()
    for tid in task_ids:
        if tid in by_id:
            ordered.append(by_id[tid])
            seen.add(tid)
    for t in tasks:
        if t["id"] not in seen:
            ordered.append(t)
    _save(ordered)
    return ordered
```

**Verificação:** `python -c "from hermes_cli.code_tasks import create_task, list_tasks; t = create_task('Teste', 'desc'); assert list_tasks()[0]['title'] == 'Teste'; print('OK')"`

---

## Task 2: Adicionar endpoints REST em `hermes_cli/web_server.py`

**Objetivo:** Expor API REST para o frontend consumir

**Arquivo:** `hermes_cli/web_server.py` (MODIFICAR — adicionar após os endpoints de cron, ~linha 2687)

**Inserir após `# Profile management endpoints`:**
```python
# ---------------------------------------------------------------------------
# Codes — task queue endpoints
# ---------------------------------------------------------------------------

class CodeTaskCreate(BaseModel):
    title: str
    description: str = ""

class CodeTaskUpdate(BaseModel):
    updates: dict


@app.get("/api/codes/tasks")
async def list_code_tasks(status: str = ""):
    from hermes_cli.code_tasks import list_tasks
    return list_tasks(status=status or None)


@app.get("/api/codes/tasks/{task_id}")
async def get_code_task(task_id: str):
    from hermes_cli.code_tasks import get_task
    task = get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.post("/api/codes/tasks")
async def create_code_task(body: CodeTaskCreate):
    from hermes_cli.code_tasks import create_task
    return create_task(title=body.title, description=body.description)


@app.put("/api/codes/tasks/{task_id}")
async def update_code_task(task_id: str, body: CodeTaskUpdate):
    from hermes_cli.code_tasks import update_task
    task = update_task(task_id, body.updates)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@app.delete("/api/codes/tasks/{task_id}")
async def delete_code_task(task_id: str):
    from hermes_cli.code_tasks import delete_task
    if not delete_task(task_id):
        raise HTTPException(status_code=404, detail="Task not found")
    return {"ok": True}


@app.post("/api/codes/tasks/reorder")
async def reorder_code_tasks(body: dict):
    """body: {"task_ids": ["id1", "id2", ...]} — tasks nesta ordem viram as primeiras."""
    from hermes_cli.code_tasks import reorder_tasks
    task_ids = body.get("task_ids", [])
    return reorder_tasks(task_ids)
```

**Verificação:** Reiniciar o dashboard e testar com curl:
```bash
curl -s http://localhost:9119/api/codes/tasks | python -m json.tool
```

---

## Task 3: Adicionar tipos TypeScript na API do frontend

**Objetivo:** Tipos e métodos para consumir a API de tasks

**Arquivo:** `web/src/lib/api.ts` (MODIFICAR — adicionar interface + métodos)

**Inserir interface:**
```typescript
export interface CodeTask {
  id: string;
  title: string;
  description: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  created_at: string;
  completed_at: string | null;
  session_id: string | null;
  result: string | null;
}
```

**Inserir métodos no objeto `api`:**
```typescript
  // ── Codes / task queue ──
  listCodeTasks: (status?: string) => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    return fetchJSON<CodeTask[]>(`/api/codes/tasks${qs}`);
  },
  getCodeTask: (id: string) =>
    fetchJSON<CodeTask>(`/api/codes/tasks/${encodeURIComponent(id)}`),
  createCodeTask: (body: { title: string; description?: string }) =>
    fetchJSON<CodeTask>("/api/codes/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateCodeTask: (id: string, updates: Partial<Pick<CodeTask, "title" | "description" | "status" | "result">>) =>
    fetchJSON<CodeTask>(`/api/codes/tasks/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updates }),
    }),
  deleteCodeTask: (id: string) =>
    fetchJSON<{ ok: boolean }>(`/api/codes/tasks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  reorderCodeTasks: (taskIds: string[]) =>
    fetchJSON<CodeTask[]>("/api/codes/tasks/reorder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task_ids: taskIds }),
    }),
```

---

## Task 4: Criar página `CodesPage.tsx`

**Objetivo:** Interface completa para gerenciar a fila de tasks

**Arquivo:** `web/src/pages/CodesPage.tsx` (CRIAR)

A página deve ter:
- Título "Codes" com badge de contagem de tasks pendentes
- Formulário para adicionar nova task (título + descrição opcional)
- Lista de tasks existentes com:
  - Status (badge colorido: pending=amarelo, in_progress=azul, completed=verde, cancelled=cinza)
  - Título
  - Descrição truncada
  - Data de criação
  - Botões: editar, deletar, marcar como concluída/cancelada
- Seção "Próxima task" destacando a primeira pendente
- Drag and drop simples para reordenar (ou botões up/down)
- Botão "Run Next" que o Fabiano pode clicar para disparar a próxima task (abre o chat com a task como prompt)

**Estrutura do componente:**
```tsx
import { useState, useEffect, useCallback } from "react";
import { Code, Plus, Play, Trash2, CheckCircle2, XCircle, Clock, ChevronUp, ChevronDown, Edit3, Loader2 } from "lucide-react";
import { Badge } from "@nous-research/ui/ui/components/badge";
import { Button } from "@nous-research/ui/ui/components/button";
import { H2, Typography } from "@/components/NouiTypography";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";  // se existir, senão usar Input
import { api, type CodeTask } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/useToast";
import { Toast } from "@/components/Toast";
import { useI18n } from "@/i18n";
import { usePageHeader } from "@/contexts/usePageHeader";

const STATUS_STYLE: Record<string, { label: string; className: string }> = {
  pending: { label: "Pending", className: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30" },
  in_progress: { label: "Running", className: "bg-blue-500/15 text-blue-400 border-blue-500/30" },
  completed: { label: "Done", className: "bg-green-500/15 text-green-400 border-green-500/30" },
  cancelled: { label: "Cancelled", className: "bg-muted text-muted-foreground border-border" },
};

export default function CodesPage() {
  // ... implementação completa
}
```

---

## Task 5: Adicionar rota e item de menu em `App.tsx`

**Objetivo:** Integrar a página no dashboard

**Arquivo:** `web/src/App.tsx` (MODIFICAR)

**Passo 1 — Import:**
```typescript
import CodesPage from "@/pages/CodesPage";
```

**Passo 2 — Adicionar rota em `BUILTIN_ROUTES_CORE`:**
```typescript
  "/codes": CodesPage,
```

**Passo 3 — Adicionar item de menu em `BUILTIN_NAV_REST` (após cron, antes de skills):**
```typescript
  { path: "/codes", labelKey: "codes", label: "Codes", icon: Code },
```

**Passo 4 — Adicionar `labelKey` no tipo `app.nav` em `i18n/types.ts`:**
```typescript
      codes: string;
```

**Passo 5 — Adicionar traduções.** Para cada arquivo de locale, adicionar:
- EN: `codes: "Codes"`
- PT: `codes: "Codes"` (mantém o nome próprio)

---

## Task 6: Adicionar traduções i18n para a página Codes

**Objetivo:** Textos traduzíveis para a página

**Arquivo:** `web/src/i18n/types.ts` (MODIFICAR)

Adicionar após `cron: { ... }`:
```typescript
  codes: {
    title: string;
    newTask: string;
    titlePlaceholder: string;
    descPlaceholder: string;
    addTask: string;
    pendingTasks: string;
    completedTasks: string;
    noTasks: string;
    runNext: string;
    runAll: string;
    nextTask: string;
    deleteConfirm: string;
    status: {
      pending: string;
      in_progress: string;
      completed: string;
      cancelled: string;
    };
  };
```

E adicionar traduções reais nos arquivos de locale.

---

## Task 7: Build e teste

**Objetivo:** Compilar e verificar que tudo funciona

```bash
cd ~/.hermes/hermes-agent/web
npm run build
```

Depois iniciar o dashboard e verificar:
- Menu lateral mostra "Codes" com ícone Code
- Página carrega em `/codes`
- CRUD de tasks funciona
- Endpoints REST respondem corretamente

---

## Integração com o Agente (Fluxo de Uso)

Quando o Fabiano quiser que eu execute as tasks:

1. Ele pode digitar no chat: "execute as tasks do Codes"
2. Eu leio `~/.hermes/code_tasks.json` com `read_file`
3. Processo tasks pendentes em ordem
4. Para cada task:
   - Marco como `in_progress` via API
   - Executo o que foi pedido
   - Marco como `completed` com resultado, ou `cancelled` se falhar
5. Reporto progresso ao Fabiano

Ou ele pode clicar "Run Next" na página, que navega para o chat com a task como prompt inicial.

---

## Riscos e Tradeoffs

- **Armazenamento JSON simples**: bom para começar; se crescer muito, migrar para SQLite
- **Sem autenticação extra**: mesmo token de sessão do dashboard
- **Reordenação**: feita via endpoint dedicado com lista de IDs
- **Execução**: o agente lê o arquivo JSON diretamente (não precisa de endpoint especial)
