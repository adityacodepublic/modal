import { create } from "zustand";
import { normalizeServerInput } from "./config";
import { McpManager } from "./manager";
import { loadEncryptedServers, saveEncryptedServers } from "./storage";
import type {
  McpConnectionTestResult,
  McpServerConfig,
  McpServerInput,
  McpServerRuntimeState,
  McpToolCallResult,
  McpToolDeclaration,
} from "./types";

const manager = new McpManager();
let initializePromise: Promise<void> | null = null;
let syncSequence = 0;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildRuntimeMap(
  servers: McpServerConfig[],
  previous: Record<string, McpServerRuntimeState> = {},
): Record<string, McpServerRuntimeState> {
  const next: Record<string, McpServerRuntimeState> = {};
  for (const server of servers) {
    const existing = previous[server.id];
    if (!server.enabled) {
      next[server.id] = {
        serverId: server.id,
        status: "disabled",
        tools: [],
      };
      continue;
    }
    if (
      existing &&
      existing.status !== "disabled" &&
      existing.status !== "failed"
    ) {
      next[server.id] = existing;
    } else {
      next[server.id] = {
        serverId: server.id,
        status: "connecting",
        tools: [],
      };
    }
  }
  return next;
}

export type McpStore = {
  servers: McpServerConfig[];
  runtime: Record<string, McpServerRuntimeState>;
  toolDeclarations: McpToolDeclaration[];
  initialized: boolean;
  syncing: boolean;
  storageError: string | null;
  initialize: () => Promise<void>;
  addServer: (input: McpServerInput) => Promise<McpServerConfig>;
  updateServer: (
    serverId: string,
    input: McpServerInput,
  ) => Promise<McpServerConfig>;
  removeServer: (serverId: string) => Promise<void>;
  setServerEnabled: (serverId: string, enabled: boolean) => Promise<void>;
  refreshAll: () => Promise<void>;
  testServer: (input: McpServerInput) => Promise<McpConnectionTestResult>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<McpToolCallResult>;
};

export const useMcpStore = create<McpStore>((set, get) => {
  const syncFromState = async (forceServerIds?: Set<string>) => {
    const requestId = ++syncSequence;
    const snapshot = get().servers;
    set({ syncing: true });

    try {
      const statuses = await manager.syncServers(snapshot, {
        forceServerIds,
      });
      if (requestId !== syncSequence) return;
      const runtime: Record<string, McpServerRuntimeState> = {};
      for (const status of statuses) {
        runtime[status.serverId] = status;
      }
      set({
        runtime,
        toolDeclarations: manager.getToolDeclarations(),
        syncing: false,
      });
    } catch (error) {
      if (requestId !== syncSequence) return;
      set({ syncing: false, storageError: errorMessage(error) });
    }
  };

  return {
    servers: [],
    runtime: {},
    toolDeclarations: [],
    initialized: false,
    syncing: false,
    storageError: null,

    initialize: async () => {
      if (initializePromise) {
        return initializePromise;
      }
      initializePromise = (async () => {
        let servers: McpServerConfig[] = [];
        let storageError: string | null = null;
        try {
          servers = await loadEncryptedServers();
        } catch (error) {
          storageError = errorMessage(error);
          console.warn("[MCP] Could not load encrypted servers:", error);
        }
        set({
          servers,
          runtime: buildRuntimeMap(servers),
          storageError,
          initialized: true,
        });
        await syncFromState();
      })();
      return initializePromise;
    },

    addServer: async (input) => {
      const existingServers = get().servers;
      const config = normalizeServerInput(input);
      if (
        existingServers.some(
          (server) =>
            server.name.toLowerCase() === config.name.toLowerCase(),
        )
      ) {
        throw new Error(`An MCP server named "${config.name}" already exists.`);
      }
      const nextServers = [...existingServers, config];
      await saveEncryptedServers(nextServers);
      set({
        servers: nextServers,
        runtime: buildRuntimeMap(nextServers, get().runtime),
        storageError: null,
      });
      void syncFromState();
      return config;
    },

    updateServer: async (serverId, input) => {
      const existingServers = get().servers;
      const existing = existingServers.find((server) => server.id === serverId);
      if (!existing) {
        throw new Error("MCP server was not found.");
      }
      const config = normalizeServerInput(
        {
          ...input,
          enabled: input.enabled ?? existing.enabled,
        },
        existing,
      );
      if (
        existingServers.some(
          (server) =>
            server.id !== serverId &&
            server.name.toLowerCase() === config.name.toLowerCase(),
        )
      ) {
        throw new Error(`An MCP server named "${config.name}" already exists.`);
      }
      const nextServers = existingServers.map((server) =>
        server.id === serverId ? config : server,
      );
      await saveEncryptedServers(nextServers);
      const runtime = buildRuntimeMap(nextServers, get().runtime);
      if (runtime[serverId] && config.enabled) {
        runtime[serverId] = {
          serverId,
          status: "connecting",
          tools: [],
        };
      }
      set({ servers: nextServers, runtime, storageError: null });
      void syncFromState();
      return config;
    },

    removeServer: async (serverId) => {
      const existingServers = get().servers;
      const nextServers = existingServers.filter(
        (server) => server.id !== serverId,
      );
      await saveEncryptedServers(nextServers);
      const runtime = { ...get().runtime };
      delete runtime[serverId];
      set({ servers: nextServers, runtime, storageError: null });
      void syncFromState();
    },

    setServerEnabled: async (serverId, enabled) => {
      const existingServers = get().servers;
      const nextServers = existingServers.map((server) =>
        server.id === serverId
          ? { ...server, enabled, updatedAt: Date.now() }
          : server,
      );
      await saveEncryptedServers(nextServers);
      const runtime = buildRuntimeMap(nextServers, get().runtime);
      if (runtime[serverId] && enabled) {
        runtime[serverId] = {
          serverId,
          status: "connecting",
          tools: [],
        };
      }
      set({ servers: nextServers, runtime, storageError: null });
      void syncFromState();
    },

    refreshAll: async () => {
      const enabledIds = get()
        .servers.filter((server) => server.enabled)
        .map((server) => server.id);
      const runtime = { ...get().runtime };
      for (const id of enabledIds) {
        runtime[id] = { serverId: id, status: "connecting", tools: [] };
      }
      set({ runtime });
      void syncFromState(new Set(enabledIds));
    },

    testServer: async (input) => {
      try {
        const config = normalizeServerInput(input);
        return await manager.testConnection(config);
      } catch (error) {
        return { ok: false, tools: [], error: errorMessage(error) };
      }
    },

    callTool: async (name, args) => manager.callTool(name, args),
  };
});

export function getMcpManagerForTests(): McpManager {
  return manager;
}
