import { Badge } from "@nous-research/ui/ui/components/badge";
import { Button } from "@nous-research/ui/ui/components/button";
import { Markdown } from "@/components/Markdown";
import { api } from "@/lib/api";
import { HERMES_BASE_PATH } from "@/lib/api";
import { GatewayClient, type ConnectionState } from "@/lib/gatewayClient";
import { executeSlash } from "@/lib/slashExec";
import { cn } from "@/lib/utils";
import { PluginSlot } from "@/plugins";
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Mic,
  Music2,
  PanelRight,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Square,
  Wrench,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";

type ChatRole = "user" | "assistant" | "system" | "tool";
type AttachmentKind = "image" | "audio" | "file";
type AttachmentStatus = "uploading" | "ready" | "error";

interface ChatAttachment {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  kind: AttachmentKind;
  status: AttachmentStatus;
  path?: string;
  objectUrl?: string;
  error?: string;
}

interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  streaming?: boolean;
  attachments?: ChatAttachment[];
}

interface SessionInfo {
  cwd?: string;
  model?: string;
  provider?: string;
  session_key?: string;
  credential_warning?: string;
}

interface ResumeMessage {
  role?: string;
  text?: string;
  name?: string;
  context?: string;
}

interface ActiveTool {
  tool_id: string;
  name: string;
  context: string;
  started_at: number;
}

interface CompletedTool {
  tool_id: string;
  name: string;
  duration_s?: number;
  summary?: string;
}

interface SidebarTodo {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
}

interface ActivityItem {
  id: string;
  kind: string;
  text: string;
  ts: number;
}

const SIDEBAR_STORAGE_KEY = "hermes.dashboard.chat.sidebar";

interface UploadResponse {
  ok: boolean;
  name: string;
  path: string;
  size: number;
  content_type: string;
  kind: AttachmentKind;
}

const STATE_LABEL: Record<ConnectionState, string> = {
  idle: "idle",
  connecting: "conectando",
  open: "online",
  closed: "offline",
  error: "erro",
};

const STATE_TONE: Record<
  ConnectionState,
  "secondary" | "warning" | "success" | "destructive"
> = {
  idle: "secondary",
  connecting: "warning",
  open: "success",
  closed: "secondary",
  error: "destructive",
};

const CHAT_ACTIVE_SESSION_KEY = "hermes.dashboard.chat.activeSession";
const CHAT_MESSAGES_PREFIX = "hermes.dashboard.chat.messages.";
const CHAT_MESSAGE_CACHE_LIMIT = 200;

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function compactModelName(model?: string) {
  return (model || "Hermes").split("/").slice(-1)[0] || "Hermes";
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function preferredAudioMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  return (
    [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus",
      "audio/ogg",
    ].find((type) => MediaRecorder.isTypeSupported(type)) || ""
  );
}

function audioExtension(mimeType: string) {
  const type = mimeType.toLowerCase();
  if (type.includes("mp4")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  return "webm";
}

function fileKind(file: File): AttachmentKind {
  const type = file.type.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return "audio";

  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "tiff", "tif", "heic"].includes(ext)) {
    return "image";
  }
  if (["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac", "webm"].includes(ext)) {
    return "audio";
  }
  return "file";
}

function dragHasFiles(event: ReactDragEvent<HTMLElement>) {
  return Array.from(event.dataTransfer?.types || []).includes("Files");
}

function normalizeMessageText(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

function resumeMessagesToChat(messages: ResumeMessage[]): ChatMessage[] {
  return messages
    .map((m): ChatMessage | null => {
      if (m.role === "user") {
        return { id: uid("resume-user"), role: "user", text: m.text || "" };
      }
      if (m.role === "assistant") {
        return { id: uid("resume-assistant"), role: "assistant", text: m.text || "" };
      }
      if (m.role === "tool") {
        const label = m.name ? `Tool: ${m.name}` : "Tool";
        const detail = m.context ? `${label}\n${m.context}` : label;
        return { id: uid("resume-tool"), role: "tool", text: detail };
      }
      return null;
    })
    .filter((m): m is ChatMessage => Boolean(m && m.text.trim()));
}

function dedupeAssistantMessages(messages: ChatMessage[]) {
  return messages.reduce<ChatMessage[]>((acc, message) => {
    const previous = acc[acc.length - 1];
    const sameAssistantText =
      previous?.role === "assistant" &&
      message.role === "assistant" &&
      normalizeMessageText(previous.text) &&
      normalizeMessageText(previous.text) === normalizeMessageText(message.text);

    if (sameAssistantText) {
      acc[acc.length - 1] = {
        ...message,
        id: previous.id,
        streaming: Boolean(previous.streaming && message.streaming),
      };
      return acc;
    }

    acc.push(message);
    return acc;
  }, []);
}

function readActiveChatSession() {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(CHAT_ACTIVE_SESSION_KEY) || "";
  } catch {
    return "";
  }
}

function rememberActiveChatSession(sessionKey: string) {
  if (typeof window === "undefined" || !sessionKey) return;
  try {
    window.localStorage.setItem(CHAT_ACTIVE_SESSION_KEY, sessionKey);
  } catch {
    // Local storage is only a convenience cache; the SQLite session store is authoritative.
  }
}

function chatMessageCacheKey(sessionKey: string) {
  return `${CHAT_MESSAGES_PREFIX}${sessionKey}`;
}

function serializableMessages(messages: ChatMessage[]) {
  return dedupeAssistantMessages(messages)
    .slice(-CHAT_MESSAGE_CACHE_LIMIT)
    .map((message) => ({
      ...message,
      streaming: false,
      attachments: message.attachments?.map(({ objectUrl: _objectUrl, ...attachment }) => attachment),
    }));
}

function cacheChatMessages(sessionKey: string, messages: ChatMessage[]) {
  if (typeof window === "undefined" || !sessionKey) return;
  try {
    window.localStorage.setItem(
      chatMessageCacheKey(sessionKey),
      JSON.stringify(serializableMessages(messages)),
    );
  } catch {
    // Best-effort cache; full transcripts are still saved by Hermes itself.
  }
}

function readCachedChatMessages(sessionKey: string): ChatMessage[] {
  if (typeof window === "undefined" || !sessionKey) return [];
  try {
    const raw = window.localStorage.getItem(chatMessageCacheKey(sessionKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .map((item): ChatMessage | null => {
        if (!item || typeof item !== "object") return null;
        const role = (item as { role?: string }).role;
        if (!["user", "assistant", "system", "tool"].includes(role || "")) return null;
        const text = typeof (item as { text?: unknown }).text === "string" ? (item as { text: string }).text : "";
        const id = typeof (item as { id?: unknown }).id === "string" ? (item as { id: string }).id : uid(role || "msg");
        const attachments = Array.isArray((item as { attachments?: unknown }).attachments)
          ? ((item as { attachments: ChatAttachment[] }).attachments || []).filter(Boolean)
          : undefined;
        return {
          id,
          role: role as ChatRole,
          text,
          streaming: false,
          attachments,
        };
      })
      .filter((item): item is ChatMessage => Boolean(item));
  } catch {
    return [];
  }
}

async function uploadChatAttachment(file: File): Promise<UploadResponse> {
  const token = window.__HERMES_SESSION_TOKEN__ || "";
  if (!token) throw new Error("Token da sessao indisponivel.");

  const headers = new Headers();
  headers.set("X-Hermes-Session-Token", token);
  headers.set("X-Hermes-Filename", encodeURIComponent(file.name || "attachment"));
  headers.set("Content-Type", file.type || "application/octet-stream");

  const response = await fetch(`${HERMES_BASE_PATH}/api/chat/uploads`, {
    method: "POST",
    headers,
    body: file,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => response.statusText);
    let message = text || response.statusText;
    try {
      const parsed = JSON.parse(text) as { detail?: string };
      message = parsed.detail || message;
    } catch {
      // Keep the raw response text when it is not JSON.
    }
    throw new Error(message);
  }

  return response.json() as Promise<UploadResponse>;
}

function attachmentPromptNote(attachment: ChatAttachment) {
  const details = [
    `Nome: ${attachment.name}`,
    attachment.path ? `Caminho local: ${attachment.path}` : null,
    attachment.mimeType ? `Tipo: ${attachment.mimeType}` : null,
    `Tamanho: ${formatBytes(attachment.size)}`,
  ].filter(Boolean);

  if (attachment.kind === "audio") {
    return [
      "[Audio anexado pelo usuario]",
      ...details,
      "Se o conteudo do audio for relevante, transcreva esse arquivo local antes de responder.",
    ].join("\n");
  }

  return ["[Arquivo anexado pelo usuario]", ...details].join("\n");
}

async function buildPromptWithAttachments(
  client: GatewayClient,
  sessionId: string,
  text: string,
  attachments: ChatAttachment[],
) {
  const notes: string[] = [];
  const imageNames: string[] = [];

  for (const attachment of attachments) {
    if (!attachment.path) continue;

    if (attachment.kind === "image") {
      try {
        await client.request(
          "image.attach",
          { session_id: sessionId, path: attachment.path },
          30_000,
        );
        imageNames.push(attachment.name);
      } catch (err) {
        notes.push(
          [
            "[Imagem anexada pelo usuario]",
            `Nome: ${attachment.name}`,
            `Caminho local: ${attachment.path}`,
            `Aviso: nao consegui conectar a imagem nativamente (${err instanceof Error ? err.message : String(err)}).`,
          ].join("\n"),
        );
      }
      continue;
    }

    notes.push(attachmentPromptNote(attachment));
  }

  const imageOnlyPrompt =
    imageNames.length && !text.trim()
      ? `Analise ${imageNames.length === 1 ? "a imagem anexada" : "as imagens anexadas"}: ${imageNames.join(", ")}.`
      : "";

  return [text.trim(), imageOnlyPrompt, ...notes].filter(Boolean).join("\n\n");
}

export default function ChatPage({ isActive = true }: { isActive?: boolean }) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const resumeParam = searchParams.get("resume");
  const [gw, setGw] = useState<GatewayClient | null>(null);
  const [state, setState] = useState<ConnectionState>("idle");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [persistentSessionId, setPersistentSessionId] = useState<string | null>(() =>
    resumeParam || readActiveChatSession() || null,
  );
  const [info, setInfo] = useState<SessionInfo>({});
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [activeTools, setActiveTools] = useState<Map<string, ActiveTool>>(new Map());
  const [toolHistory, setToolHistory] = useState<CompletedTool[]>([]);
  const [sidebarTodos, setSidebarTodos] = useState<SidebarTodo[]>([]);
  const [reasoning, setReasoning] = useState("");
  const [reasoningStreaming, setReasoningStreaming] = useState(false);
  const [activityFeed, setActivityFeed] = useState<ActivityItem[]>([]);
  const [toolHistoryExpanded, setToolHistoryExpanded] = useState(false);
  const [reasoningExpanded, setReasoningExpanded] = useState(false);
  const [banner, setBanner] = useState<string | null>(() =>
    typeof window !== "undefined" && !window.__HERMES_SESSION_TOKEN__
      ? "Token da sessao indisponivel. Abra pelo dashboard do Hermes."
      : null,
  );
  const [pendingClarifyId, setPendingClarifyId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef(0);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const currentAssistantRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const persistentSessionIdRef = useRef<string | null>(resumeParam || readActiveChatSession() || null);
  const sidebarOpenRef = useRef(false);
  const dragDepthRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);
  const [recordingState, setRecordingState] = useState<"idle" | "recording" | "processing">("idle");
  const [recordingDurationMs, setRecordingDurationMs] = useState(0);
  const [portalRoot] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" ? document.body : null,
  );

  const appendMessage = useCallback((message: Omit<ChatMessage, "id">) => {
    const id = uid(message.role);
    setMessages((prev) => [...prev, { ...message, id }]);
    return id;
  }, []);

  const appendSystem = useCallback(
    (text: string) => appendMessage({ role: "system", text }),
    [appendMessage],
  );

  const updateCurrentAssistant = useCallback((text: string, streaming: boolean) => {
    setMessages((prev) => {
      let target = currentAssistantRef.current;
      if (!target || !prev.some((m) => m.id === target)) {
        const lastStreaming = [...prev].reverse().find((m) => m.role === "assistant" && m.streaming);
        if (lastStreaming) target = lastStreaming.id;
      }

      if (!target || !prev.some((m) => m.id === target)) {
        const finalText = normalizeMessageText(text);
        const lastAssistant = [...prev].reverse().find((m) => m.role === "assistant");
        if (
          !streaming &&
          finalText &&
          lastAssistant &&
          normalizeMessageText(lastAssistant.text) === finalText
        ) {
          return dedupeAssistantMessages(
            prev.map((m) => (m.id === lastAssistant.id ? { ...m, streaming: false } : m)),
          );
        }

        target = uid("assistant");
        currentAssistantRef.current = target;
        return dedupeAssistantMessages([
          ...prev,
          { id: target, role: "assistant", text, streaming },
        ]);
      }

      currentAssistantRef.current = target;
      return dedupeAssistantMessages(
        prev.map((m) => (m.id === target ? { ...m, text: text || m.text, streaming } : m)),
      );
    });
  }, []);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
  }, [sidebarOpen]);

  useEffect(() => {
    persistentSessionIdRef.current = persistentSessionId;
    if (persistentSessionId) rememberActiveChatSession(persistentSessionId);
  }, [persistentSessionId]);

  useEffect(() => {
    if (persistentSessionId && messages.length > 0) {
      cacheChatMessages(persistentSessionId, messages);
    }
  }, [messages, persistentSessionId]);

  useEffect(() => {
    if (!isActive) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, isActive]);

  useEffect(() => {
    if (!isActive) return;
    inputRef.current?.focus();
  }, [isActive]);

  useEffect(() => {
    const objectUrls = objectUrlsRef.current;
    return () => {
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.clear();
    };
  }, []);

  useEffect(() => {
    if (recordingState !== "recording") return;
    const timer = window.setInterval(() => {
      setRecordingDurationMs(Date.now() - recordingStartedAtRef.current);
    }, 250);
    return () => window.clearInterval(timer);
  }, [recordingState]);

  useEffect(() => {
    return () => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
      }
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const client = new GatewayClient();
    setGw(client);
    const unsubs: Array<() => void> = [];

    unsubs.push(client.onState((next) => !cancelled && setState(next)));
    unsubs.push(
      client.on<SessionInfo>("session.info", (ev) => {
        if (cancelled) return;
        if (ev.session_id) {
          setSessionId(ev.session_id);
          sessionIdRef.current = ev.session_id;
        }
        if (ev.payload) {
          setInfo((prev) => ({ ...prev, ...ev.payload }));
          if (ev.payload.session_key) {
            setPersistentSessionId(ev.payload.session_key);
            persistentSessionIdRef.current = ev.payload.session_key;
            rememberActiveChatSession(ev.payload.session_key);
          }
        }
      }),
    );
    unsubs.push(
      client.on("message.start", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        setBusy(true);
        setMessages((prev) => {
          const current = currentAssistantRef.current;
          if (current && prev.some((m) => m.id === current && m.role === "assistant" && m.streaming)) {
            return prev;
          }
          const id = uid("assistant");
          currentAssistantRef.current = id;
          return [...prev, { id, role: "assistant", text: "", streaming: true }];
        });
      }),
    );
    unsubs.push(
      client.on<{ text?: string }>("message.delta", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        const text = ev.payload?.text || "";
        if (!text) return;
        setMessages((prev) => {
          let target = currentAssistantRef.current;
          if (!target || !prev.some((m) => m.id === target)) {
            target = uid("assistant");
            currentAssistantRef.current = target;
            return [...prev, { id: target, role: "assistant", text, streaming: true }];
          }
          return prev.map((m) =>
            m.id === target ? { ...m, text: `${m.text}${text}`, streaming: true } : m,
          );
        });
      }),
    );
    unsubs.push(
      client.on<{ text?: string; warning?: string }>("message.complete", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        updateCurrentAssistant(ev.payload?.text || "", false);
        currentAssistantRef.current = null;
        setBusy(false);
        if (ev.payload?.warning) appendSystem(ev.payload.warning);
      }),
    );
    unsubs.push(
      client.on<{ name?: string; context?: string; tool_id?: string }>("tool.start", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        const name = ev.payload?.name || "tool";
        const tool_id = ev.payload?.tool_id || uid("tool");
        appendMessage({
          role: "tool",
          text: ev.payload?.context ? `${name}\n${ev.payload.context}` : name,
        });
        if (sidebarOpenRef.current) {
          setActiveTools((prev) => {
            const next = new Map(prev);
            next.set(tool_id, {
              tool_id,
              name,
              context: ev.payload?.context || "",
              started_at: Date.now(),
            });
            return next;
          });
        }
      }),
    );
    unsubs.push(
      client.on<{
        tool_id?: string;
        name?: string;
        duration_s?: number;
        summary?: string;
        todos?: SidebarTodo[];
      }>("tool.complete", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        const tool_id = ev.payload?.tool_id;
        if (tool_id) {
          setActiveTools((prev) => {
            const next = new Map(prev);
            next.delete(tool_id);
            return next;
          });
          setToolHistory((prev) => {
            const entry: CompletedTool = {
              tool_id,
              name: ev.payload?.name || "tool",
              duration_s: ev.payload?.duration_s,
              summary: ev.payload?.summary,
            };
            const next = [entry, ...prev].slice(0, 50);
            return next;
          });
        }
        if (ev.payload?.todos?.length) {
          setSidebarTodos(ev.payload.todos);
        }
      }),
    );
    unsubs.push(
      client.on<{ name?: string; preview?: string }>("tool.progress", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        // progress updates are lightweight — just append to feed
      }),
    );
    unsubs.push(
      client.on<{ text?: string }>("reasoning.delta", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        setReasoningStreaming(true);
        setReasoning((prev) => prev + (ev.payload?.text || ""));
      }),
    );
    unsubs.push(
      client.on<{ text?: string }>("reasoning.available", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        if (ev.payload?.text) {
          setReasoning(ev.payload.text);
          setReasoningStreaming(false);
        }
      }),
    );
    unsubs.push(
      client.on<{ text?: string }>("thinking.delta", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        setReasoningStreaming(true);
        setReasoning((prev) => prev + (ev.payload?.text || ""));
      }),
    );
    unsubs.push(
      client.on<{ kind?: string; text?: string }>("status.update", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        if (ev.payload?.text) {
          setActivityFeed((prev) => {
            const item: ActivityItem = {
              id: uid("activity"),
              kind: ev.payload?.kind || "info",
              text: ev.payload?.text || "",
              ts: Date.now(),
            };
            return [item, ...prev].slice(0, 20);
          });
        }
      }),
    );
    unsubs.push(
      client.on<{ message?: string }>("error", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        appendSystem(ev.payload?.message || "Erro no Hermes.");
        setBusy(false);
      }),
    );
    unsubs.push(
      client.on<{ question?: string; choices?: string[]; request_id?: string }>(
        "clarify.request",
        (ev) => {
          if (cancelled) return;
          if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
          setPendingClarifyId(ev.payload?.request_id || null);
          appendSystem(
            [
              ev.payload?.question || "Hermes precisa de uma resposta sua.",
              ...(ev.payload?.choices?.length ? [`Opcoes: ${ev.payload.choices.join(", ")}`] : []),
            ].join("\n"),
          );
          setBusy(false);
        },
      ),
    );
    unsubs.push(
      client.on<{ command?: string; description?: string }>("approval.request", (ev) => {
        if (cancelled) return;
        if (ev.session_id && ev.session_id !== sessionIdRef.current) return;
        appendSystem(
          `Aprovacao pendente: ${ev.payload?.command || "acao"}\n${ev.payload?.description || "Digite /approve ou /deny."}`,
        );
        setBusy(false);
      }),
    );

    client
      .connect()
      .then(async () => {
        if (cancelled) return;
        const rememberedSession = resumeParam || readActiveChatSession();
        if (rememberedSession) {
          let targetSession = rememberedSession;
          try {
            const latest = await api.getSessionLatestDescendant(rememberedSession);
            targetSession = latest.session_id || rememberedSession;
          } catch {
            targetSession = rememberedSession;
          }

          if (cancelled) return;

          const resumed = await client.request<{
            session_id: string;
            resumed?: string;
            messages?: ResumeMessage[];
            info?: SessionInfo;
          }>("session.resume", { session_id: targetSession, cols: 100 });
          if (cancelled) return;
          setSessionId(resumed.session_id);
          sessionIdRef.current = resumed.session_id;
          const persistentKey = resumed.info?.session_key || resumed.resumed || targetSession;
          setPersistentSessionId(persistentKey);
          persistentSessionIdRef.current = persistentKey;
          rememberActiveChatSession(persistentKey);
          if (resumed.info) setInfo((prev) => ({ ...prev, ...resumed.info }));
          if (resumed.messages?.length) {
            setMessages(resumeMessagesToChat(resumed.messages));
          } else {
            setMessages(readCachedChatMessages(persistentKey));
          }
          return;
        }

        const created = await client.request<{ session_id: string; info?: SessionInfo }>(
          "session.create",
          { cols: 100 },
        );
        if (cancelled) return;
        setSessionId(created.session_id);
        sessionIdRef.current = created.session_id;
        const persistentKey = created.info?.session_key || created.session_id;
        setPersistentSessionId(persistentKey);
        persistentSessionIdRef.current = persistentKey;
        rememberActiveChatSession(persistentKey);
        setMessages(readCachedChatMessages(persistentKey));
        if (created.info) setInfo((prev) => ({ ...prev, ...created.info }));
      })
      .catch((err: Error) => {
        if (!cancelled) {
          if (resumeParam || readActiveChatSession()) {
            void client
              .request<{ session_id: string; info?: SessionInfo }>("session.create", { cols: 100 })
              .then((created) => {
                if (cancelled) return;
                setSessionId(created.session_id);
                sessionIdRef.current = created.session_id;
                const persistentKey = created.info?.session_key || created.session_id;
                setPersistentSessionId(persistentKey);
                persistentSessionIdRef.current = persistentKey;
                rememberActiveChatSession(persistentKey);
                setMessages([]);
                if (created.info) setInfo((prev) => ({ ...prev, ...created.info }));
                setBanner(null);
              })
              .catch(() => {
                if (!cancelled) {
                  setBanner(err.message);
                  setState("error");
                }
              });
          } else {
            setBanner(err.message);
            setState("error");
          }
        }
      });

    return () => {
      cancelled = true;
      unsubs.forEach((off) => off());
      client.close();
    };
  }, [appendMessage, appendSystem, resumeParam, updateCurrentAssistant]);

  const queueAttachments = useCallback((files: File[]) => {
    const selected = files.filter(Boolean);
    if (!selected.length) return;

    const queued = selected.map((file) => {
      const kind = fileKind(file);
      const objectUrl = kind === "image" || kind === "audio" ? URL.createObjectURL(file) : undefined;
      if (objectUrl) objectUrlsRef.current.add(objectUrl);

      return {
        file,
        attachment: {
          id: uid("attachment"),
          name: file.name || "attachment",
          size: file.size,
          mimeType: file.type || "application/octet-stream",
          kind,
          status: "uploading" as const,
          objectUrl,
        },
      };
    });

    setPendingAttachments((prev) => [...prev, ...queued.map(({ attachment }) => attachment)]);

    queued.forEach(({ file, attachment }) => {
      uploadChatAttachment(file)
        .then((uploaded) => {
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.id === attachment.id
                ? {
                    ...item,
                    name: uploaded.name || item.name,
                    size: uploaded.size || item.size,
                    mimeType: uploaded.content_type || item.mimeType,
                    kind: uploaded.kind || item.kind,
                    path: uploaded.path,
                    status: "ready",
                  }
                : item,
            ),
          );
        })
        .catch((err) => {
          setPendingAttachments((prev) =>
            prev.map((item) =>
              item.id === attachment.id
                ? {
                    ...item,
                    status: "error",
                    error: err instanceof Error ? err.message : String(err),
                  }
                : item,
            ),
          );
      });
    });
  }, []);

  const handleAttachmentSelect = useCallback(
    (files: FileList | null) => {
      queueAttachments(Array.from(files || []));
    },
    [queueAttachments],
  );

  const stopRecordingTracks = useCallback(() => {
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
  }, []);

  const finishVoiceRecording = useCallback(
    (mimeType: string) => {
      const chunks = recordingChunksRef.current;
      recordingChunksRef.current = [];
      mediaRecorderRef.current = null;
      stopRecordingTracks();
      setRecordingDurationMs(0);
      setRecordingState("idle");

      if (!chunks.length) {
        appendSystem("Nenhum audio foi capturado.");
        return;
      }

      const type = mimeType || chunks[0]?.type || "audio/webm";
      const blob = new Blob(chunks, { type });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const file = new File([blob], `voice-command-${stamp}.${audioExtension(type)}`, {
        type,
        lastModified: Date.now(),
      });
      queueAttachments([file]);
    },
    [appendSystem, queueAttachments, stopRecordingTracks],
  );

  const startVoiceRecording = useCallback(async () => {
    if (recordingState !== "idle") return;
    if (state !== "open") {
      appendSystem("Conecte o Hermes antes de gravar audio.");
      return;
    }
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      appendSystem("Gravacao de audio indisponivel neste navegador.");
      return;
    }

    setRecordingState("processing");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = preferredAudioMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);

      recordingChunksRef.current = [];
      recordingStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data?.size) recordingChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        mediaRecorderRef.current = null;
        recordingChunksRef.current = [];
        stopRecordingTracks();
        setRecordingDurationMs(0);
        setRecordingState("idle");
        appendSystem("Erro ao gravar audio.");
      };
      recorder.onstop = () => finishVoiceRecording(recorder.mimeType || mimeType || "audio/webm");

      recordingStartedAtRef.current = Date.now();
      setRecordingDurationMs(0);
      recorder.start();
      setRecordingState("recording");
    } catch (err) {
      mediaRecorderRef.current = null;
      recordingChunksRef.current = [];
      stopRecordingTracks();
      setRecordingDurationMs(0);
      setRecordingState("idle");
      const denied =
        err instanceof DOMException &&
        (err.name === "NotAllowedError" || err.name === "SecurityError");
      appendSystem(
        denied
          ? "Permissao de microfone negada."
          : err instanceof Error
            ? err.message
            : "Nao consegui iniciar a gravacao.",
      );
    }
  }, [appendSystem, finishVoiceRecording, recordingState, state, stopRecordingTracks]);

  const stopVoiceRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    setRecordingState("processing");
    recorder.stop();
  }, []);

  const removePendingAttachment = useCallback((id: string) => {
    setPendingAttachments((prev) => {
      const attachment = prev.find((item) => item.id === id);
      if (attachment?.objectUrl) {
        URL.revokeObjectURL(attachment.objectUrl);
        objectUrlsRef.current.delete(attachment.objectUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const sendPrompt = useCallback(
    async (text: string, attachments: ChatAttachment[] = []) => {
      const client = gw;
      const sid = sessionIdRef.current;
      if (!client || !sid) return;
      const promptText = await buildPromptWithAttachments(client, sid, text, attachments);
      appendMessage({ role: "user", text, attachments });
      setBusy(true);
      await client.request(
        "prompt.submit",
        { session_id: sid, text: promptText || "Analise os anexos enviados." },
        5_000,
      );
    },
    [appendMessage, gw],
  );

  const handleInterrupt = useCallback(async () => {
    const client = gw;
    const sid = sessionIdRef.current;
    if (!client || !sid || state !== "open") return;

    try {
      await client.request("session.interrupt", { session_id: sid }, 10_000);
      const currentAssistant = currentAssistantRef.current;
      setMessages((prev) =>
        prev.map((message) =>
          message.id === currentAssistant && message.streaming
            ? { ...message, text: message.text || "Interrompido.", streaming: false }
            : message,
        ),
      );
      currentAssistantRef.current = null;
      setPendingClarifyId(null);
      setBusy(false);
      appendSystem("Acao interrompida.");
    } catch (err) {
      appendSystem(err instanceof Error ? err.message : String(err));
    }
  }, [appendSystem, gw, state]);

  const startNewSession = useCallback(async () => {
    const client = gw;
    if (!client || state !== "open" || busy) return;

    try {
      const created = await client.request<{ session_id: string; info?: SessionInfo }>(
        "session.create",
        { cols: 100 },
      );
      setSessionId(created.session_id);
      sessionIdRef.current = created.session_id;
      const persistentKey = created.info?.session_key || created.session_id;
      setPersistentSessionId(persistentKey);
      persistentSessionIdRef.current = persistentKey;
      rememberActiveChatSession(persistentKey);
      setInfo(created.info || {});
      setMessages([]);
      setDraft("");
      setPendingAttachments([]);
      setPendingClarifyId(null);
      setActiveTools(new Map());
      setToolHistory([]);
      setSidebarTodos([]);
      setReasoning("");
      setReasoningStreaming(false);
      setActivityFeed([]);
      currentAssistantRef.current = null;
      navigate("/chat", { replace: true });
    } catch (err) {
      appendSystem(err instanceof Error ? err.message : String(err));
    }
  }, [appendSystem, busy, gw, navigate, state]);

  const handleDragEnter = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setDragActive(true);
  }, []);

  const handleDragOver = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = state === "open" ? "copy" : "none";
  }, [state]);

  const handleDragLeave = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }, []);

  const handleDrop = useCallback(
    (event: ReactDragEvent<HTMLElement>) => {
      if (!dragHasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setDragActive(false);

      if (state !== "open") {
        appendSystem("Conecte o Hermes antes de anexar arquivos.");
        return;
      }

      queueAttachments(Array.from(event.dataTransfer.files || []));
    },
    [appendSystem, queueAttachments, state],
  );

  const handleSubmit = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault();
      const text = draft.trim();
      const readyAttachments = pendingAttachments.filter(
        (attachment) => attachment.status === "ready" && attachment.path,
      );
      const uploading = pendingAttachments.some((attachment) => attachment.status === "uploading");

      if ((!text && !readyAttachments.length) || !gw || !sessionIdRef.current) return;
      if (uploading) {
        appendSystem("Aguarde o upload dos anexos terminar.");
        return;
      }
      if (busy && !pendingClarifyId) return;
      if (pendingClarifyId && readyAttachments.length) {
        appendSystem("Responda a pergunta pendente em texto; os anexos continuam no composer.");
        return;
      }

      setDraft("");
      if (readyAttachments.length) {
        const sentIds = new Set(readyAttachments.map((attachment) => attachment.id));
        setPendingAttachments((prev) => prev.filter((attachment) => !sentIds.has(attachment.id)));
      }

      try {
        if (pendingClarifyId) {
          appendMessage({ role: "user", text });
          await gw.request("clarify.respond", {
            session_id: sessionIdRef.current,
            request_id: pendingClarifyId,
            answer: text,
          });
          setPendingClarifyId(null);
          setBusy(true);
          return;
        }

        if (text === "/approve" || text === "/deny") {
          appendMessage({ role: "user", text });
          await gw.request("approval.respond", {
            session_id: sessionIdRef.current,
            choice: text === "/approve" ? "allow_once" : "deny",
          });
          return;
        }

        if (text.startsWith("/") && readyAttachments.length === 0) {
          if (text === "/sidebar" || text.startsWith("/sidebar ")) {
            const arg = text.replace(/^\/sidebar\s*/, "").trim();
            const next =
              arg === "on" || arg === "true" || arg === "1"
                ? true
                : arg === "off" || arg === "false" || arg === "0"
                  ? false
                  : !sidebarOpen;
            setSidebarOpen(next);
            try {
              window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
            } catch {
              // non-critical
            }
            appendSystem(`sidebar ${next ? "ativada" : "desativada"}`);
            return;
          }
          await executeSlash({
            command: text,
            sessionId: sessionIdRef.current,
            gw,
            callbacks: {
              sys: appendSystem,
              send: sendPrompt,
            },
          });
          return;
        }

        await sendPrompt(text, readyAttachments);
      } catch (err) {
        appendSystem(err instanceof Error ? err.message : String(err));
        setBusy(false);
      }
    },
    [
      appendMessage,
      appendSystem,
      busy,
      draft,
      gw,
      pendingAttachments,
      pendingClarifyId,
      sendPrompt,
      sidebarOpen,
    ],
  );

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    void handleSubmit();
  };

  const welcome = useMemo(
    () =>
      messages.length === 0 && !banner
        ? "Manda uma mensagem para o Hermes. Este chat e local, separado do WhatsApp."
        : null,
    [banner, messages.length],
  );
  const visibleMessages = useMemo(() => dedupeAssistantMessages(messages), [messages]);
  const hasUploadingAttachments = pendingAttachments.some((attachment) => attachment.status === "uploading");
  const hasReadyAttachments = pendingAttachments.some((attachment) => attachment.status === "ready");
  const isRecording = recordingState === "recording";
  const recordingProcessing = recordingState === "processing";
  const recordingDurationLabel = formatDuration(recordingDurationMs);
  const canSubmit =
    state === "open" &&
    !hasUploadingAttachments &&
    !isRecording &&
    !recordingProcessing &&
    Boolean(draft.trim() || hasReadyAttachments) &&
    (!busy || Boolean(pendingClarifyId));
  const canInterrupt = state === "open" && Boolean(sessionId) && busy && !pendingClarifyId;

  const todoProgress = useMemo(() => {
    const total = sidebarTodos.length;
    if (!total) return null;
    const done = sidebarTodos.filter(
      (t) => t.status === "completed" || t.status === "cancelled",
    ).length;
    return { done, total, pct: Math.round((done / total) * 100) };
  }, [sidebarTodos]);

  const sidebar = useMemo(() => {
    if (!sidebarOpen || !portalRoot) return null;

    const activeToolsArr = Array.from(activeTools.values());
    const hasActiveTools = activeToolsArr.length > 0;
    const hasTodos = sidebarTodos.length > 0;
    const hasReasoning = reasoning.length > 0;
    const visibleHistory = toolHistoryExpanded ? toolHistory : toolHistory.slice(0, 4);
    const visibleFeed = activityFeed.slice(0, 10);
    const statusIcon = (s: SidebarTodo["status"]) => {
      switch (s) {
        case "completed":
          return <CheckCircle2 className="h-3.5 w-3.5 text-success" />;
        case "in_progress":
          return <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />;
        case "cancelled":
          return <X className="h-3.5 w-3.5 text-destructive" />;
        default:
          return <div className="h-3.5 w-3.5 rounded-full border-2 border-muted-foreground/40" />;
      }
    };

    return createPortal(
      <>
        <button
          aria-label="Fechar sidebar"
          onClick={() => {
            setSidebarOpen(false);
            try {
              window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "false");
            } catch {
              // non-critical
            }
          }}
          className="fixed inset-0 z-[55] block bg-background-base/55 backdrop-blur-sm"
        />
        <aside
          className={cn(
            "fixed right-0 top-0 z-[60] flex h-dvh w-[min(22rem,calc(100vw-2rem))] flex-col",
            "border-l border-border bg-card text-card-foreground shadow-[0_20px_48px_rgba(10,18,42,0.16)]",
          )}
        >
          {/* Header */}
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
            <div className="flex items-center gap-2 text-[0.9rem] font-bold">
              <PanelRight className="h-4 w-4 text-primary" />
              Atividade
            </div>
            <Button
              ghost
              size="icon"
              onClick={() => {
                setSidebarOpen(false);
                try {
                  window.localStorage.setItem(SIDEBAR_STORAGE_KEY, "false");
                } catch {
                  // non-critical
                }
              }}
              aria-label="Fechar sidebar"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {/* Progress Tracker */}
            {hasTodos && (
              <div className="rounded-[14px] border border-border bg-secondary p-3">
                <div className="flex items-center gap-2 text-[0.72rem] font-bold text-muted-foreground">
                  <ListChecks className="h-3.5 w-3.5" />
                  Progresso
                </div>
                {todoProgress && (
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[0.7rem] text-muted-foreground">
                      <span>
                        {todoProgress.done}/{todoProgress.total}
                      </span>
                      <span>{todoProgress.pct}%</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-card">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-300"
                        style={{ width: `${todoProgress.pct}%` }}
                      />
                    </div>
                  </div>
                )}
                <div className="mt-2 space-y-0.5">
                  {sidebarTodos.slice(0, 15).map((t) => (
                    <div key={t.id} className="flex items-center gap-2 py-0.5">
                      {statusIcon(t.status)}
                      <span
                        className={cn(
                          "truncate text-[0.73rem]",
                          t.status === "completed" || t.status === "cancelled"
                            ? "text-muted-foreground line-through"
                            : "text-foreground",
                        )}
                      >
                        {t.content}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Active Tools */}
            {hasActiveTools && (
              <div className="rounded-[14px] border border-border bg-secondary p-3">
                <div className="flex items-center gap-2 text-[0.72rem] font-bold text-muted-foreground">
                  <Wrench className="h-3.5 w-3.5" />
                  Ferramentas ativas
                </div>
                <div className="mt-2 space-y-2">
                  {activeToolsArr.map((tool) => (
                    <div
                      key={tool.tool_id}
                      className="flex items-start gap-2 rounded-[10px] border border-border/60 bg-card p-2"
                    >
                      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                      <div className="min-w-0">
                        <div className="truncate text-[0.76rem] font-semibold text-foreground">
                          {tool.name}
                        </div>
                        {tool.context && (
                          <div className="mt-0.5 truncate text-[0.68rem] text-muted-foreground">
                            {tool.context}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Reasoning Pane */}
            {hasReasoning && (
              <div className="rounded-[14px] border border-border bg-secondary p-3">
                <button
                  onClick={() => setReasoningExpanded(!reasoningExpanded)}
                  className="flex w-full items-center gap-2 text-[0.72rem] font-bold text-muted-foreground hover:text-foreground"
                >
                  <Brain className="h-3.5 w-3.5" />
                  Raciocínio
                  {reasoningStreaming && (
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                  )}
                  <span className="ml-auto">
                    {reasoningExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>
                {reasoningExpanded && (
                  <div className="mt-2 whitespace-pre-wrap break-words text-[0.72rem] leading-relaxed text-muted-foreground">
                    {reasoning.slice(0, 3000)}
                    {reasoning.length > 3000 && (
                      <span className="text-muted-foreground/50"> ...</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Tool History */}
            {toolHistory.length > 0 && (
              <div className="rounded-[14px] border border-border bg-secondary p-3">
                <button
                  onClick={() => setToolHistoryExpanded(!toolHistoryExpanded)}
                  className="flex w-full items-center gap-2 text-[0.72rem] font-bold text-muted-foreground hover:text-foreground"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  Histórico ({toolHistory.length})
                  <span className="ml-auto">
                    {toolHistoryExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>
                <div className="mt-2 space-y-1.5">
                  {visibleHistory.map((t) => (
                    <div
                      key={t.tool_id}
                      className="flex items-center gap-2 rounded-[8px] px-2 py-1 text-[0.7rem]"
                    >
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-success" />
                      <span className="font-semibold text-foreground">
                        {t.name}
                      </span>
                      {t.duration_s != null && (
                        <span className="text-muted-foreground">
                          {t.duration_s < 1
                            ? `${Math.round(t.duration_s * 1000)}ms`
                            : `${t.duration_s.toFixed(1)}s`}
                        </span>
                      )}
                      {t.summary && (
                        <span className="truncate text-muted-foreground">
                          — {t.summary}
                        </span>
                      )}
                    </div>
                  ))}
                  {!toolHistoryExpanded && toolHistory.length > 4 && (
                    <div className="text-[0.68rem] text-muted-foreground px-2">
                      +{toolHistory.length - 4} mais...
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Activity Feed */}
            {visibleFeed.length > 0 && (
              <div className="rounded-[14px] border border-border bg-secondary p-3">
                <div className="flex items-center gap-2 text-[0.72rem] font-bold text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5" />
                  Atividade
                </div>
                <div className="mt-2 space-y-1">
                  {visibleFeed.map((a) => (
                    <div
                      key={a.id}
                      className="truncate rounded-[6px] px-2 py-1 text-[0.68rem] text-muted-foreground"
                    >
                      {a.text}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Model Info (always show) */}
            <div className="mt-auto rounded-[14px] border border-border bg-secondary p-3">
              <div className="text-[0.72rem] font-bold text-muted-foreground">modelo</div>
              <div className="mt-1 text-[0.82rem] font-semibold text-foreground">
                {compactModelName(info.model)}
              </div>
              {info.provider && (
                <div className="mt-0.5 text-[0.68rem] text-muted-foreground">{info.provider}</div>
              )}
            </div>
          </div>
        </aside>
      </>,
      portalRoot,
    );
  }, [
    sidebarOpen,
    portalRoot,
    activeTools,
    toolHistory,
    sidebarTodos,
    reasoning,
    reasoningStreaming,
    activityFeed,
    toolHistoryExpanded,
    reasoningExpanded,
    info.model,
    info.provider,
    todoProgress,
    setToolHistoryExpanded,
    setReasoningExpanded,
    setSidebarOpen,
  ]);

  return (
    <div className="flex min-h-0 flex-1 flex-col normal-case">
      <PluginSlot name="chat:top" />
      {sidebar}

      <section
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-border bg-card shadow-[0_12px_28px_rgba(10,18,42,0.08)]"
      >
        {dragActive && (
          <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-[14px] border-2 border-dashed border-primary/60 bg-primary/10 text-primary shadow-[0_18px_42px_rgba(10,18,42,0.16)] backdrop-blur-sm">
            <div className="flex flex-col items-center gap-2 rounded-[12px] bg-card/90 px-5 py-4 text-center shadow-sm">
              <Paperclip className="h-5 w-5" />
              <div className="text-[0.9rem] font-semibold">Solte para anexar</div>
              <div className="text-[0.74rem] text-muted-foreground">
                imagens, audios e arquivos
              </div>
            </div>
          </div>
        )}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-[0.9rem] font-bold text-primary-foreground">
              H
            </div>
            <div className="min-w-0">
              <div className="truncate text-[0.95rem] font-bold text-foreground">Hermes</div>
              <div className="truncate text-[0.75rem] text-muted-foreground">{compactModelName(info.model)}</div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state]}</Badge>
            <Button
              ghost
              size="icon"
              onClick={startNewSession}
              disabled={state !== "open" || busy}
              aria-label="Nova sessao"
              title="Nova sessao"
              className="rounded-full border border-border text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
            </Button>
            <Button
              ghost
              size="icon"
              onClick={() => {
                const next = !sidebarOpen;
                setSidebarOpen(next);
                try {
                  window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
                } catch {
                  // non-critical
                }
              }}
              aria-label={sidebarOpen ? "Fechar atividade" : "Abrir atividade"}
              title={sidebarOpen ? "Fechar atividade" : "Abrir atividade"}
              className={cn(
                "rounded-full border border-border text-muted-foreground hover:bg-secondary hover:text-foreground",
                sidebarOpen && "bg-primary/10 text-primary border-primary/30",
              )}
            >
              <PanelRight className="h-4 w-4" />
            </Button>
          </div>
        </header>

        {banner && (
          <div className="mx-3 mt-3 flex items-start gap-2 rounded-[12px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-[0.82rem] text-destructive sm:mx-4">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{banner}</div>
          </div>
        )}

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
          {welcome && (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center py-16 text-center">
              <div className="grid h-12 w-12 place-items-center rounded-full bg-accent text-accent-foreground">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="mt-4 text-[0.9rem] leading-relaxed text-muted-foreground">{welcome}</div>
            </div>
          )}

          <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
            {visibleMessages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="shrink-0 border-t border-border bg-card px-3 py-3 sm:px-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              handleAttachmentSelect(event.target.files);
              event.target.value = "";
            }}
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm"
            multiple
            className="hidden"
            onChange={(event) => {
              handleAttachmentSelect(event.target.files);
              event.target.value = "";
            }}
          />
          {(isRecording || recordingProcessing) && (
            <div className="mx-auto mb-2 flex max-w-3xl items-center justify-between gap-3 rounded-[14px] border border-primary/30 bg-primary/10 px-3 py-2 text-[0.78rem] text-primary">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full bg-primary",
                    isRecording && "animate-pulse",
                  )}
                />
                <span className="truncate font-semibold">
                  {isRecording ? `Gravando ${recordingDurationLabel}` : "Preparando audio..."}
                </span>
              </div>
              {isRecording && (
                <Button
                  type="button"
                  ghost
                  onClick={stopVoiceRecording}
                  className="h-7 shrink-0 rounded-full px-3 text-[0.72rem] text-primary hover:bg-card"
                >
                  Parar
                </Button>
              )}
            </div>
          )}
          {pendingAttachments.length > 0 && (
            <div className="mx-auto mb-2 flex max-w-3xl flex-wrap gap-2">
              {pendingAttachments.map((attachment) => (
                <PendingAttachmentPill
                  key={attachment.id}
                  attachment={attachment}
                  onRemove={() => removePendingAttachment(attachment.id)}
                />
              ))}
            </div>
          )}
          <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-[22px] border border-border bg-secondary p-1.5 shadow-[0_4px_14px_rgba(10,18,42,0.06)]">
            <Button
              type="button"
              ghost
              size="icon"
              disabled={state !== "open"}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Anexar imagem, audio ou arquivo"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground"
            >
              <Paperclip className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              ghost
              size="icon"
              disabled={state !== "open"}
              onClick={() => audioInputRef.current?.click()}
              aria-label="Anexar audio"
              title="Anexar audio"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground"
            >
              <Music2 className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              ghost
              size="icon"
              disabled={state !== "open" || recordingProcessing}
              onClick={isRecording ? stopVoiceRecording : startVoiceRecording}
              aria-label={isRecording ? "Parar gravacao" : "Gravar comando de voz"}
              title={isRecording ? "Parar gravacao" : "Gravar comando de voz"}
              className={cn(
                "grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground",
                isRecording && "bg-destructive/10 text-destructive hover:bg-destructive/10 hover:text-destructive",
              )}
            >
              {isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </Button>
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onComposerKeyDown}
              rows={1}
              disabled={state !== "open"}
              placeholder={pendingClarifyId ? "Responda aqui..." : "Mensagem..."}
              className={cn(
                "max-h-32 min-h-10 flex-1 resize-none bg-transparent px-3 py-2",
                "text-[0.92rem] leading-6 text-foreground outline-none placeholder:text-muted-foreground",
                "disabled:cursor-not-allowed disabled:opacity-60",
              )}
            />
            <Button
              type="button"
              size="icon"
              onClick={handleInterrupt}
              disabled={!canInterrupt}
              aria-label="Interromper"
              title="Interromper"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card p-0 text-muted-foreground hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive disabled:opacity-45"
            >
              <Square className="m-0 h-4 w-4" />
            </Button>
            <Button
              type="submit"
              size="icon"
              disabled={!canSubmit}
              aria-label="Enviar"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary p-0 text-primary-foreground hover:bg-primary/90 [&>svg]:shrink-0"
            >
              {(busy && !pendingClarifyId) || hasUploadingAttachments ? (
                <Loader2 className="m-0 h-4 w-4 animate-spin" />
              ) : (
                <Send className="m-0 h-4 w-4 translate-x-[1px]" />
              )}
            </Button>
          </div>
        </form>
      </section>

      <PluginSlot name="chat:bottom" />
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  if (message.role === "system" || message.role === "tool") {
    return (
      <div className="flex justify-center">
        <div className="max-w-[85%] rounded-[12px] border border-border bg-secondary px-3 py-2 text-[0.78rem] leading-relaxed text-muted-foreground">
          {message.role === "tool" && (
            <span className="mr-1 inline-flex align-middle text-success">
              <CheckCircle2 className="h-3 w-3" />
            </span>
          )}
          <span className="whitespace-pre-wrap">{message.text}</span>
        </div>
      </div>
    );
  }

  const user = message.role === "user";
  return (
    <div className={cn("flex w-full", user ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[82%] rounded-[14px] px-4 py-2.5 text-[0.92rem] leading-relaxed shadow-sm",
          user
            ? "rounded-br-[6px] bg-primary text-primary-foreground"
            : "rounded-bl-[6px] border border-border bg-card text-card-foreground",
        )}
      >
        {message.attachments?.length ? (
          <div className={cn("mb-2 grid gap-2", message.text ? "" : "mb-0")}>
            {message.attachments.map((attachment) => (
              <AttachmentPreview key={attachment.id} attachment={attachment} inUserBubble={user} />
            ))}
          </div>
        ) : null}
        {user ? (
          message.text ? <div className="whitespace-pre-wrap">{message.text}</div> : null
        ) : message.text ? (
          <Markdown content={message.text} streaming={message.streaming} />
        ) : (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>digitando...</span>
          </div>
        )}
      </div>
    </div>
  );
}

function AttachmentGlyph({ kind, className }: { kind: AttachmentKind; className?: string }) {
  if (kind === "image") return <ImageIcon className={className} />;
  if (kind === "audio") return <Music2 className={className} />;
  return <FileText className={className} />;
}

function PendingAttachmentPill({
  attachment,
  onRemove,
}: {
  attachment: ChatAttachment;
  onRemove: () => void;
}) {
  const uploading = attachment.status === "uploading";
  const failed = attachment.status === "error";

  return (
    <div
      className={cn(
        "flex max-w-full items-center gap-2 rounded-[12px] border bg-secondary px-2 py-1.5 text-[0.76rem]",
        failed ? "border-destructive/30 text-destructive" : "border-border text-foreground",
      )}
    >
      {attachment.kind === "image" && attachment.objectUrl ? (
        <img src={attachment.objectUrl} alt="" className="h-8 w-8 rounded-[8px] object-cover" />
      ) : (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-card text-muted-foreground">
          <AttachmentGlyph kind={attachment.kind} className="h-4 w-4" />
        </span>
      )}
      <span className="min-w-0">
        <span className="block truncate font-semibold">{attachment.name}</span>
        <span className="block truncate text-muted-foreground">
          {uploading ? "enviando..." : failed ? attachment.error || "erro no upload" : formatBytes(attachment.size)}
        </span>
      </span>
      {uploading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
      <Button
        type="button"
        ghost
        size="icon"
        onClick={onRemove}
        aria-label={`Remover ${attachment.name}`}
        className="h-7 w-7 shrink-0 rounded-full text-muted-foreground hover:bg-card hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function AttachmentPreview({
  attachment,
  inUserBubble,
}: {
  attachment: ChatAttachment;
  inUserBubble: boolean;
}) {
  const subtle = inUserBubble
    ? "border-primary-foreground/25 bg-primary-foreground/10 text-primary-foreground"
    : "border-border bg-secondary text-foreground";
  const muted = inUserBubble ? "text-primary-foreground/75" : "text-muted-foreground";

  if (attachment.kind === "image" && attachment.objectUrl) {
    return (
      <figure className={cn("overflow-hidden rounded-[12px] border", subtle)}>
        <img src={attachment.objectUrl} alt={attachment.name} className="max-h-64 w-full object-cover" />
        <figcaption className={cn("flex items-center gap-2 px-2.5 py-1.5 text-[0.72rem]", muted)}>
          <ImageIcon className="h-3.5 w-3.5" />
          <span className="truncate">{attachment.name}</span>
        </figcaption>
      </figure>
    );
  }

  if (attachment.kind === "audio" && attachment.objectUrl) {
    return (
      <div className={cn("rounded-[12px] border p-2", subtle)}>
        <div className="mb-2 flex items-center gap-2 text-[0.76rem] font-semibold">
          <Music2 className="h-4 w-4" />
          <span className="truncate">{attachment.name}</span>
        </div>
        <audio controls src={attachment.objectUrl} className="h-9 w-full max-w-[18rem]" />
      </div>
    );
  }

  return (
    <div className={cn("flex items-center gap-2 rounded-[12px] border px-2.5 py-2", subtle)}>
      <AttachmentGlyph kind={attachment.kind} className="h-4 w-4 shrink-0" />
      <span className="min-w-0">
        <span className="block truncate font-semibold">{attachment.name}</span>
        <span className={cn("block text-[0.72rem]", muted)}>{formatBytes(attachment.size)}</span>
      </span>
    </div>
  );
}

declare global {
  interface Window {
    __HERMES_SESSION_TOKEN__?: string;
  }
}
