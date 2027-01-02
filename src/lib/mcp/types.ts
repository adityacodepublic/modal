export type McpHeader = {
  key: string;
  value: string;
};

export type McpServerConfig = {
  id: string;
  name: string;
  url: string;
  headers: McpHeader[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};

export type McpServerInput = {
  id?: string;
  name: string;
  url: string;
  headers?: McpHeader[];
  enabled?: boolean;
};

export type McpToolInfo = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type McpConnectionStatus =
  | "disabled"
  | "connecting"
  | "connected"
  | "failed";

export type McpServerRuntimeState = {
  serverId: string;
  status: McpConnectionStatus;
  error?: string;
  tools: McpToolInfo[];
  connectedAt?: number;
};

export type McpToolDeclaration = {
  /** Namespaced name exposed to Gemini (starts with `mcp_`, <= 64 chars). */
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  serverId: string;
  serverName: string;
  originalName: string;
};

export type McpToolCallResult = {
  ok: boolean;
  text: string;
  images?: Array<{
    mimeType: string;
    data: string;
  }>;
};

export type McpConnectionTestResult = {
  ok: boolean;
  tools: McpToolInfo[];
  transport?: "streamable-http" | "sse";
  error?: string;
};
