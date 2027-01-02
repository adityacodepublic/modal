import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Plug,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import {
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { formatHeadersText, parseHeadersText } from "@/lib/mcp/config";
import { useMcpStore } from "@/lib/mcp/store";
import type {
  McpConnectionStatus,
  McpConnectionTestResult,
  McpServerConfig,
} from "@/lib/mcp/types";

type McpModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

type FormState = {
  name: string;
  url: string;
  headersText: string;
};

type TestFeedback = {
  label: string;
  pending: boolean;
  result?: McpConnectionTestResult;
};

const EMPTY_FORM: FormState = {
  name: "",
  url: "",
  headersText: "",
};

const STATUS_META: Record<
  McpConnectionStatus,
  { label: string; className: string }
> = {
  connected: {
    label: "Connected",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  connecting: {
    label: "Connecting",
    className: "border-amber-200 bg-amber-50 text-amber-700",
  },
  failed: {
    label: "Failed",
    className: "border-red-200 bg-red-50 text-red-700",
  },
  disabled: {
    label: "Disabled",
    className: "border-zinc-200 bg-zinc-100 text-zinc-500",
  },
};

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

function TestResultBanner({ feedback }: { feedback: TestFeedback }) {
  if (feedback.pending) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
        <Loader2 className="size-3.5 animate-spin" />
        Testing {feedback.label}...
      </div>
    );
  }

  const result = feedback.result;
  if (!result) return null;

  if (result.ok) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
        <div className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="size-3.5 shrink-0" />
          <span>
            {feedback.label} connected via{" "}
            {result.transport === "sse" ? "SSE" : "Streamable HTTP"} ·{" "}
            {result.tools.length} tool
            {result.tools.length === 1 ? "" : "s"}
          </span>
        </div>
        {result.tools.length > 0 ? (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {result.tools.map((tool) => (
              <span
                key={tool.name}
                title={tool.description}
                className="rounded-md bg-emerald-100/80 px-1.5 py-0.5 font-mono text-[10px] text-emerald-800"
              >
                {tool.name}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
      <span className="break-words">
        {result.error ?? `${feedback.label} connection failed.`}
      </span>
    </div>
  );
}

export function McpModal({ open, onOpenChange }: McpModalProps) {
  const servers = useMcpStore((state) => state.servers);
  const runtime = useMcpStore((state) => state.runtime);
  const syncing = useMcpStore((state) => state.syncing);
  const storageError = useMcpStore((state) => state.storageError);
  const addServer = useMcpStore((state) => state.addServer);
  const updateServer = useMcpStore((state) => state.updateServer);
  const removeServer = useMcpStore((state) => state.removeServer);
  const setServerEnabled = useMcpStore((state) => state.setServerEnabled);
  const refreshAll = useMcpStore((state) => state.refreshAll);
  const testServer = useMcpStore((state) => state.testServer);

  const [mode, setMode] = useState<"list" | "form">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testFeedback, setTestFeedback] = useState<TestFeedback | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const isTestPending = testFeedback?.pending === true;

  useEffect(() => {
    if (open) return;
    setMode("list");
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setActionError(null);
    setSaving(false);
    setTestFeedback(null);
    setConfirmDeleteId(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (mode === "form") {
        setMode("list");
        setEditingId(null);
        setFormError(null);
        setTestFeedback(null);
        return;
      }
      onOpenChange(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [mode, onOpenChange, open]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const openAddForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setActionError(null);
    setTestFeedback(null);
    setMode("form");
  };

  const openEditForm = (server: McpServerConfig) => {
    setEditingId(server.id);
    setForm({
      name: server.name,
      url: server.url,
      headersText: formatHeadersText(server.headers),
    });
    setFormError(null);
    setActionError(null);
    setTestFeedback(null);
    setMode("form");
  };

  const closeForm = () => {
    setMode("list");
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setTestFeedback(null);
  };

  const buildFormInput = () => {
    const headers = parseHeadersText(form.headersText);
    return {
      id: editingId ?? undefined,
      name: form.name,
      url: form.url,
      headers,
    };
  };

  const handleTestForm = async () => {
    setFormError(null);
    let input;
    try {
      input = buildFormInput();
    } catch (error) {
      setFormError(getErrorMessage(error, "Invalid MCP server configuration."));
      return;
    }
    setTestFeedback({
      label: form.name.trim() || form.url.trim() || "server",
      pending: true,
    });
    const result = await testServer(input);
    setTestFeedback({
      label: form.name.trim() || form.url.trim() || "server",
      pending: false,
      result,
    });
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    setFormError(null);
    let input;
    try {
      input = buildFormInput();
    } catch (error) {
      setFormError(getErrorMessage(error, "Invalid MCP server configuration."));
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await updateServer(editingId, input);
      } else {
        await addServer(input);
      }
      closeForm();
      setConfirmDeleteId(null);
    } catch (error) {
      setFormError(getErrorMessage(error, "Could not save MCP server."));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (server: McpServerConfig) => {
    setActionError(null);
    setConfirmDeleteId(null);
    try {
      await setServerEnabled(server.id, !server.enabled);
    } catch (error) {
      setActionError(
        getErrorMessage(error, "Could not update the MCP server."),
      );
    }
  };

  const handleTestExisting = async (server: McpServerConfig) => {
    setActionError(null);
    setTestFeedback({ label: server.name, pending: true });
    const result = await testServer({
      id: server.id,
      name: server.name,
      url: server.url,
      headers: server.headers,
    });
    setTestFeedback({ label: server.name, pending: false, result });
  };

  const handleDelete = async (server: McpServerConfig) => {
    setActionError(null);
    if (confirmDeleteId !== server.id) {
      setConfirmDeleteId(server.id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      await removeServer(server.id);
    } catch (error) {
      setActionError(
        getErrorMessage(error, "Could not remove the MCP server."),
      );
    }
  };

  const handleRefresh = () => {
    setActionError(null);
    void refreshAll();
  };

  const connectedServerCount = servers.filter(
    (server) => runtime[server.id]?.status === "connected",
  ).length;
  const toolCount = Object.values(runtime).reduce(
    (total, state) => total + (state.status === "connected" ? state.tools.length : 0),
    0,
  );

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/45 backdrop-blur-sm"
        aria-hidden="true"
        onClick={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-modal-title"
        className="relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-3">
            {mode === "form" ? (
              <button
                type="button"
                aria-label="Back to MCP servers"
                onClick={closeForm}
                className="inline-flex size-8 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
              >
                <ArrowLeft className="size-4" />
              </button>
            ) : (
              <span className="inline-flex size-9 items-center justify-center rounded-full bg-zinc-900 text-white">
                <Plug className="size-4" />
              </span>
            )}
            <div>
              <h2
                id="mcp-modal-title"
                className="text-lg font-semibold text-zinc-900"
              >
                {mode === "form"
                  ? editingId
                    ? "Edit MCP server"
                    : "Add MCP server"
                  : "MCP Servers"}
              </h2>
              {mode === "list" ? (
                <p className="text-xs text-zinc-500">
                  {servers.length === 0
                    ? "No servers configured"
                    : `${connectedServerCount}/${servers.filter((server) => server.enabled).length} enabled server${servers.filter((server) => server.enabled).length === 1 ? "" : "s"} connected · ${toolCount} tool${toolCount === 1 ? "" : "s"}`}
                </p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close MCP servers"
            onClick={() => onOpenChange(false)}
            className="inline-flex size-8 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {mode === "list" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-zinc-500">
                  Configs are stored encrypted in this browser (AES-GCM).
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={syncing || servers.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`size-3.5 ${syncing ? "animate-spin" : ""}`}
                    />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={openAddForm}
                    className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
                  >
                    <Plus className="size-3.5" />
                    Add server
                  </button>
                </div>
              </div>

              {storageError ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words">{storageError}</span>
                </div>
              ) : null}

              {actionError ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words">{actionError}</span>
                </div>
              ) : null}

              {testFeedback ? (
                <TestResultBanner feedback={testFeedback} />
              ) : null}

              {servers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-zinc-300 bg-zinc-50/60 px-6 py-10 text-center">
                  <Plug className="mx-auto size-6 text-zinc-400" />
                  <p className="mt-2 text-sm font-medium text-zinc-800">
                    No MCP servers yet
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-xs text-zinc-500">
                    Add a remote MCP endpoint by URL. Streamable HTTP is used
                    first, with SSE fallback. Local stdio servers can&apos;t be
                    launched from a browser.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {servers.map((server) => {
                    const state = runtime[server.id] ?? {
                      serverId: server.id,
                      status: server.enabled ? "connecting" : "disabled",
                      tools: [],
                    };
                    const meta = STATUS_META[state.status];
                    const isConfirmingDelete = confirmDeleteId === server.id;
                    return (
                      <li
                        key={server.id}
                        className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="truncate text-sm font-semibold text-zinc-900">
                                {server.name}
                              </p>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.className}`}
                              >
                                {state.status === "connecting" ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : null}
                                {meta.label}
                              </span>
                              {state.status === "connected" ? (
                                <span className="text-[11px] text-zinc-500">
                                  {state.tools.length} tool
                                  {state.tools.length === 1 ? "" : "s"}
                                </span>
                              ) : null}
                            </div>
                            <p
                              className="mt-1 truncate text-xs text-zinc-500"
                              title={server.url}
                            >
                              {server.url}
                            </p>
                            {server.headers.length > 0 ? (
                              <p className="mt-0.5 text-[11px] text-zinc-400">
                                {server.headers.length} header
                                {server.headers.length === 1 ? "" : "s"}{" "}
                                configured
                              </p>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={server.enabled}
                            aria-label={`${server.enabled ? "Disable" : "Enable"} ${server.name}`}
                            onClick={() => {
                              void handleToggle(server);
                            }}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-300 ${
                              server.enabled
                                ? "border-zinc-900 bg-zinc-900"
                                : "border-zinc-200 bg-zinc-200"
                            }`}
                          >
                            <span
                              className={`inline-block size-4 rounded-full bg-white shadow-sm transition-transform ${
                                server.enabled
                                  ? "translate-x-[22px]"
                                  : "translate-x-[3px]"
                              }`}
                            />
                          </button>
                        </div>

                        {state.status === "failed" && state.error ? (
                          <p className="mt-2 break-words rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                            {state.error}
                          </p>
                        ) : null}

                        {state.status === "connected" &&
                        state.tools.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {state.tools.slice(0, 8).map((tool) => (
                              <span
                                key={tool.name}
                                title={tool.description}
                                className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600"
                              >
                                {tool.name}
                              </span>
                            ))}
                            {state.tools.length > 8 ? (
                              <span className="px-1 text-[10px] text-zinc-400">
                                +{state.tools.length - 8} more
                              </span>
                            ) : null}
                          </div>
                        ) : null}

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void handleTestExisting(server);
                            }}
                            disabled={isTestPending}
                            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {testFeedback?.pending &&
                            testFeedback.label === server.name ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Plug className="size-3.5" />
                            )}
                            Test
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditForm(server)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900"
                          >
                            <Pencil className="size-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void handleDelete(server);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                              isConfirmingDelete
                                ? "border-red-600 bg-red-600 text-white hover:bg-red-700"
                                : "border-zinc-200 bg-white text-zinc-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                            }`}
                          >
                            <Trash2 className="size-3.5" />
                            {isConfirmingDelete ? "Confirm delete" : "Delete"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label
                  htmlFor="mcp-server-name"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Server name
                </label>
                <input
                  id="mcp-server-name"
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                  placeholder="my-server"
                  autoFocus
                  autoComplete="off"
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-zinc-400 focus:ring-2 focus:ring-zinc-200"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Used as the tool name prefix: mcp_&lt;server&gt;_&lt;tool&gt;.
                </p>
              </div>

              <div>
                <label
                  htmlFor="mcp-server-url"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Server URL
                </label>
                <input
                  id="mcp-server-url"
                  value={form.url}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      url: event.target.value,
                    }))
                  }
                  placeholder="https://example.com/mcp"
                  inputMode="url"
                  spellCheck={false}
                  autoComplete="off"
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-zinc-400 focus:ring-2 focus:ring-zinc-200"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Streamable HTTP endpoint. SSE endpoints are tried
                  automatically as a fallback. The server must allow CORS from
                  this origin.
                </p>
              </div>

              <div>
                <label
                  htmlFor="mcp-server-headers"
                  className="mb-1 block text-xs font-medium text-zinc-700"
                >
                  Headers{" "}
                  <span className="font-normal text-zinc-400">(optional)</span>
                </label>
                <textarea
                  id="mcp-server-headers"
                  value={form.headersText}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      headersText: event.target.value,
                    }))
                  }
                  rows={3}
                  placeholder={
                    "Authorization: Bearer <token>\nX-API-Key: <key>"
                  }
                  spellCheck={false}
                  className="w-full resize-y rounded-xl border border-zinc-200 bg-white px-3 py-2 font-mono text-xs text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-zinc-400 focus:ring-2 focus:ring-zinc-200"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  One <code>Header-Name: value</code> per line. Sent with every
                  request and stored encrypted in this browser.
                </p>
              </div>

              {formError ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words">{formError}</span>
                </div>
              ) : null}

              {testFeedback ? (
                <TestResultBanner feedback={testFeedback} />
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    void handleTestForm();
                  }}
                  disabled={isTestPending || saving}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isTestPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plug className="size-3.5" />
                  )}
                  Test connection
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeForm}
                    disabled={saving}
                    className="inline-flex items-center rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || isTestPending}
                    className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {saving ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : null}
                    {saving
                      ? "Saving..."
                      : editingId
                        ? "Save changes"
                        : "Add server"}
                  </button>
                </div>
              </div>

              <p className="text-[11px] leading-relaxed text-zinc-400">
                Configs (including headers) are encrypted with AES-GCM using a
                non-extractable key stored locally in this browser. Local
                stdio MCP servers are not supported in a browser build.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
