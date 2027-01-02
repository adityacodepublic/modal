import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { headersToRecord } from "./config";
import type {
  McpConnectionTestResult,
  McpServerConfig,
  McpServerRuntimeState,
  McpToolCallResult,
  McpToolDeclaration,
  McpToolInfo,
} from "./types";

const CLIENT_INFO = { name: "modal-vite", version: "1.0.0" };
const STARTUP_TIMEOUT_MS = 15_000;
const CATALOG_TIMEOUT_MS = 15_000;
const EXECUTION_TIMEOUT_MS = 60_000;
const EXECUTION_HARD_TIMEOUT_MS = 65_000;
const GEMINI_MAX_FUNCTION_DECLARATIONS = 512;

type TransportKind = "streamable-http" | "sse";

type ConnectedServer = {
  config: McpServerConfig;
  signature: string;
  client: Client;
  transport: TransportKind;
  tools: McpToolInfo[];
};

type McpToolRoute = {
  declaration: McpToolDeclaration;
  client: Client;
  originalName: string;
};

export type McpManagerOptions = {
  fetch?: typeof fetch;
};

function serverSignature(config: McpServerConfig): string {
  return JSON.stringify({
    name: config.name,
    url: config.url,
    headers: config.headers,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Produces a Gemini FunctionDeclaration-compliant, namespaced tool name:
 * `mcp_<server>_<tool>`, allowed chars only, <= 64 chars, unique.
 */
export function makeMcpToolName(
  serverName: string,
  toolName: string,
  usedNames: Set<string>,
): string {
  const normalize = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
  const seed = `${serverName}\0${toolName}`;
  let base = `mcp_${normalize(serverName)}_${normalize(toolName)}`;

  if (base.length > 64) {
    base = `${base.slice(0, 55)}_${fnv1aHex(seed)}`;
  }

  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    const tag = `_${suffix}`;
    candidate = `${base.slice(0, Math.max(1, 64 - tag.length))}${tag}`;
    suffix += 1;
  }

  usedNames.add(candidate);
  return candidate;
}

function mapTools(
  rawTools: Array<{
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
  }>,
): McpToolInfo[] {
  return rawTools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: (tool.inputSchema ?? {
      type: "object",
      properties: {},
    }) as Record<string, unknown>,
  }));
}

export function extractMcpToolCallResult(
  result: unknown,
  fallbackLabel: string,
): McpToolCallResult {
  const resObj = (result && typeof result === "object" ? result : {}) as {
    content?: unknown;
    isError?: boolean;
    structuredContent?: unknown;
  };
  const content = Array.isArray(resObj.content) ? resObj.content : [];
  const textParts: string[] = [];
  const images: Array<{ mimeType: string; data: string }> = [];

  for (const item of content) {
    if (!item || typeof item !== "object" || !("type" in item)) continue;
    const block = item as Record<string, unknown>;
    if (block.type === "text" && typeof block.text === "string") {
      textParts.push(block.text);
    } else if (
      block.type === "image" &&
      typeof block.data === "string" &&
      typeof block.mimeType === "string"
    ) {
      images.push({ mimeType: block.mimeType, data: block.data });
    } else if (
      block.type === "resource" &&
      block.resource &&
      typeof block.resource === "object"
    ) {
      const resource = block.resource as Record<string, unknown>;
      if (typeof resource.text === "string") {
        textParts.push(resource.text);
      }
    }
  }

  if (textParts.length === 0 && resObj.structuredContent !== undefined) {
    try {
      textParts.push(JSON.stringify(resObj.structuredContent));
    } catch {
      // ignore unserializable structuredContent
    }
  }

  const text =
    textParts.join("\n") ||
    (resObj.isError ? `${fallbackLabel} returned an error.` : "OK");

  return {
    ok: !resObj.isError,
    text,
    ...(images.length > 0 ? { images } : {}),
  };
}

export class McpManager {
  private connections = new Map<string, ConnectedServer>();
  private statuses = new Map<string, McpServerRuntimeState>();
  private routes = new Map<string, McpToolRoute>();
  private declarations: McpToolDeclaration[] = [];
  private syncQueue: Promise<void> = Promise.resolve();
  private disposed = false;
  private fetchImpl?: typeof fetch;

  constructor(options: McpManagerOptions = {}) {
    this.fetchImpl = options.fetch;
  }

  private async connectServer(
    config: McpServerConfig,
    label: string,
  ): Promise<{
    client: Client;
    transport: TransportKind;
    tools: McpToolInfo[];
  }> {
    const endpoint = new URL(config.url);
    const headerRecord = headersToRecord(config.headers);
    const hasHeaders = Object.keys(headerRecord).length > 0;
    const requestInit: RequestInit | undefined = hasHeaders
      ? { headers: headerRecord }
      : undefined;

    const tryTransport = async (
      kind: TransportKind,
    ): Promise<{
      client: Client;
      transport: TransportKind;
      tools: McpToolInfo[];
    }> => {
      const client = new Client(CLIENT_INFO);
      const transport =
        kind === "streamable-http"
          ? new StreamableHTTPClientTransport(endpoint, {
              requestInit,
              ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
            })
          : new SSEClientTransport(endpoint, {
              requestInit,
              ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
            });

      try {
        await withTimeout(
          client.connect(transport),
          STARTUP_TIMEOUT_MS,
          `MCP "${label}" (${kind}) startup`,
        );
        const listed = await withTimeout(
          client.listTools(),
          CATALOG_TIMEOUT_MS,
          `MCP "${label}" (${kind}) tools/list`,
        );
        return {
          client,
          transport: kind,
          tools: mapTools(listed.tools),
        };
      } catch (error) {
        await client.close().catch(() => {});
        throw error;
      }
    };

    try {
      return await tryTransport("streamable-http");
    } catch (streamableError) {
      if (
        streamableError instanceof StreamableHTTPError &&
        (streamableError.code === 401 || streamableError.code === 403)
      ) {
        throw streamableError;
      }
      try {
        return await tryTransport("sse");
      } catch (sseError) {
        throw new Error(
          `Streamable HTTP failed: ${errorMessage(streamableError)}; SSE fallback failed: ${errorMessage(sseError)}`,
        );
      }
    }
  }

  async syncServers(
    configs: McpServerConfig[],
    options: { forceServerIds?: Set<string> } = {},
  ): Promise<McpServerRuntimeState[]> {
    const run = async () => {
      if (this.disposed) return;

      const configuredIds = new Set(configs.map((config) => config.id));
      const desired = new Map<
        string,
        { config: McpServerConfig; signature: string }
      >();
      for (const config of configs) {
        if (config.enabled) {
          desired.set(config.id, {
            config,
            signature: serverSignature(config),
          });
        }
      }

      // Close removed, disabled, or edited connections.
      const toClose: Array<[string, ConnectedServer]> = [];
      for (const [id, connection] of this.connections.entries()) {
        const next = desired.get(id);
        if (
          !next ||
          next.signature !== connection.signature ||
          options.forceServerIds?.has(id)
        ) {
          toClose.push([id, connection]);
        }
      }

      await Promise.allSettled(
        toClose.map(async ([id, connection]) => {
          this.connections.delete(id);
          try {
            await connection.client.close();
          } catch {
            // ignore shutdown errors
          }
        }),
      );

      // Prune removed statuses and mark disabled ones.
      for (const id of [...this.statuses.keys()]) {
        if (!configuredIds.has(id)) {
          this.statuses.delete(id);
        }
      }
      for (const config of configs) {
        if (!config.enabled) {
          if (!this.connections.has(config.id)) {
            this.statuses.set(config.id, {
              serverId: config.id,
              status: "disabled",
              tools: [],
            });
          }
        }
      }

      const toConnect: Array<{ config: McpServerConfig; signature: string }> =
        [];
      for (const [id, entry] of desired.entries()) {
        if (!this.connections.has(id)) {
          toConnect.push(entry);
          this.statuses.set(id, {
            serverId: id,
            status: "connecting",
            tools: [],
          });
        }
      }

      if (toConnect.length > 0) {
        await Promise.allSettled(
          toConnect.map(async ({ config, signature }) => {
            if (this.disposed) return;
            try {
              const connected = await this.connectServer(config, config.name);
              if (this.disposed) {
                await connected.client.close().catch(() => {});
                return;
              }
              this.connections.set(config.id, {
                config,
                signature,
                client: connected.client,
                transport: connected.transport,
                tools: connected.tools,
              });
              this.statuses.set(config.id, {
                serverId: config.id,
                status: "connected",
                tools: connected.tools,
                connectedAt: Date.now(),
              });
              console.log(
                `[MCP] Server "${config.name}" connected via ${connected.transport} (${connected.tools.length} tools)`,
              );
            } catch (error) {
              const message = errorMessage(error);
              this.statuses.set(config.id, {
                serverId: config.id,
                status: "failed",
                tools: [],
                error: message,
              });
              console.warn(
                `[MCP] Server "${config.name}" failed to connect: ${message}`,
              );
            }
          }),
        );
      }

      this.rebuildRoutes(configs);
    };

    const next = this.syncQueue.then(run, run);
    this.syncQueue = next.catch(() => {});
    await next;
    return this.getStatuses();
  }

  private rebuildRoutes(configs: McpServerConfig[]): void {
    // Ensure deterministic ordering by server name.
    const sortedConfigs = [...configs].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const usedNames = new Set<string>();
    const nextRoutes = new Map<string, McpToolRoute>();
    const nextDeclarations: McpToolDeclaration[] = [];

    for (const config of sortedConfigs) {
      const connection = this.connections.get(config.id);
      if (!connection) continue;

      for (const tool of connection.tools) {
        if (usedNames.size >= GEMINI_MAX_FUNCTION_DECLARATIONS) {
          console.warn(
            `[MCP] Reached Gemini's ${GEMINI_MAX_FUNCTION_DECLARATIONS} function declaration limit; skipping remaining MCP tools.`,
          );
          break;
        }
        const exposedName = makeMcpToolName(
          config.name,
          tool.name,
          usedNames,
        );
        const declaration: McpToolDeclaration = {
          name: exposedName,
          description: tool.description
            ? `[MCP:${config.name}] ${tool.description}`
            : `[MCP:${config.name}] ${tool.name}`,
          inputSchema: tool.inputSchema,
          serverId: config.id,
          serverName: config.name,
          originalName: tool.name,
        };
        nextRoutes.set(exposedName, {
          declaration,
          client: connection.client,
          originalName: tool.name,
        });
        nextDeclarations.push(declaration);
      }
    }

    this.routes = nextRoutes;
    this.declarations = nextDeclarations;
  }

  getStatuses(): McpServerRuntimeState[] {
    return [...this.statuses.values()];
  }

  getToolDeclarations(): McpToolDeclaration[] {
    return [...this.declarations];
  }

  async testConnection(
    config: McpServerConfig,
  ): Promise<McpConnectionTestResult> {
    try {
      const connected = await this.connectServer(config, config.name);
      await connected.client.close().catch(() => {});
      return {
        ok: true,
        tools: connected.tools,
        transport: connected.transport,
      };
    } catch (error) {
      return {
        ok: false,
        tools: [],
        error: errorMessage(error),
      };
    }
  }

  async callTool(
    exposedName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const route = this.routes.get(exposedName);
    if (!route) {
      return {
        ok: false,
        text: `Unknown MCP tool "${exposedName}".`,
      };
    }

    try {
      const result = await withTimeout(
        route.client.callTool({
          name: route.originalName,
          arguments: args,
        }),
        Math.min(EXECUTION_TIMEOUT_MS, EXECUTION_HARD_TIMEOUT_MS),
        `MCP tool "${exposedName}"`,
      );
      return extractMcpToolCallResult(result, `MCP tool "${exposedName}"`);
    } catch (error) {
      return {
        ok: false,
        text: `MCP tool "${exposedName}" (server "${route.declaration.serverName}") failed: ${errorMessage(error)}`,
      };
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const clients = [...this.connections.values()].map((c) => c.client);
    this.connections.clear();
    this.routes.clear();
    this.declarations = [];
    this.statuses.clear();
    await Promise.allSettled(clients.map((client) => client.close()));
  }
}
