import type { McpHeader, McpServerConfig, McpServerInput } from "./types";

export const MCP_SERVER_NAME_MAX_LENGTH = 48;
export const MCP_SERVER_URL_MAX_LENGTH = 2048;

const createId = () =>
  `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function sanitizeHeaders(rawHeaders: unknown): McpHeader[] {
  if (Array.isArray(rawHeaders)) {
    return rawHeaders
      .map((entry): McpHeader | null => {
        if (!isRecord(entry)) return null;
        const key = typeof entry.key === "string" ? entry.key.trim() : "";
        const value = typeof entry.value === "string" ? entry.value : "";
        return key ? { key, value } : null;
      })
      .filter((entry): entry is McpHeader => entry !== null);
  }

  if (isRecord(rawHeaders)) {
    return Object.entries(rawHeaders)
      .map(([key, value]): McpHeader | null => {
        const trimmedKey = key.trim();
        if (!trimmedKey || typeof value !== "string") return null;
        return { key: trimmedKey, value };
      })
      .filter((entry): entry is McpHeader => entry !== null);
  }

  return [];
}

export function parseHeadersText(text: string): McpHeader[] {
  const headers: McpHeader[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const separatorIndex = line.indexOf(":");
    if (separatorIndex <= 0) {
      throw new Error(
        `Invalid header line "${line}". Use "Header-Name: value" per line.`,
      );
    }
    const key = line.slice(0, separatorIndex).trim();
    const value = line.slice(separatorIndex + 1).trim();
    if (!key) {
      throw new Error(
        `Invalid header line "${line}". Header name cannot be empty.`,
      );
    }
    if (!/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(key)) {
      throw new Error(`Invalid header name "${key}".`);
    }
    headers.push({ key, value });
  }
  return headers;
}

export function formatHeadersText(headers: McpHeader[]): string {
  return headers
    .map((header) =>
      header.value ? `${header.key}: ${header.value}` : `${header.key}:`,
    )
    .join("\n");
}

export function headersToRecord(headers: McpHeader[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const header of headers) {
    if (header.key.trim()) {
      record[header.key.trim()] = header.value;
    }
  }
  return record;
}

export function normalizeServerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Server URL is required.");
  }
  if (trimmed.length > MCP_SERVER_URL_MAX_LENGTH) {
    throw new Error("Server URL is too long.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Enter a valid HTTP or HTTPS server URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("MCP server URL must use http:// or https://.");
  }
  return parsed.toString();
}

export function normalizeServerInput(
  input: McpServerInput,
  existing?: McpServerConfig,
): McpServerConfig {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Server name is required.");
  }
  if (name.length > MCP_SERVER_NAME_MAX_LENGTH) {
    throw new Error(
      `Server name must be ${MCP_SERVER_NAME_MAX_LENGTH} characters or fewer.`,
    );
  }
  const url = normalizeServerUrl(input.url);
  const headers = sanitizeHeaders(input.headers);
  const now = Date.now();

  return {
    id: existing?.id ?? input.id?.trim() ?? createId(),
    name,
    url,
    headers,
    enabled: existing?.enabled ?? input.enabled ?? true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

export function sanitizeStoredServers(raw: unknown): McpServerConfig[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seenIds = new Set<string>();
  const servers: McpServerConfig[] = [];

  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const rawUrl = typeof entry.url === "string" ? entry.url : "";
    if (!id || !name || !rawUrl.trim() || seenIds.has(id)) continue;

    let url: string;
    try {
      url = normalizeServerUrl(rawUrl);
    } catch {
      continue;
    }

    const createdAt =
      typeof entry.createdAt === "number" && Number.isFinite(entry.createdAt)
        ? entry.createdAt
        : Date.now();
    const updatedAt =
      typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
        ? entry.updatedAt
        : createdAt;

    seenIds.add(id);
    servers.push({
      id,
      name: name.slice(0, MCP_SERVER_NAME_MAX_LENGTH),
      url,
      headers: sanitizeHeaders(entry.headers),
      enabled: entry.enabled !== false,
      createdAt,
      updatedAt,
    });
  }

  return servers;
}
