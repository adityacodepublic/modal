import { sanitizeStoredServers } from "./config";
import type { McpServerConfig } from "./types";

export const MCP_STORAGE_KEY = "modal-mcp-servers-v1";
const MCP_VAULT_DB_NAME = "modal-mcp-vault";
const MCP_VAULT_STORE_NAME = "keys";
const MCP_VAULT_KEY_ID = "mcp-server-configs";
const AES_GCM_IV_BYTES = 12;

export type EncryptedPayload = {
  version: 1;
  algorithm: "AES-GCM";
  iv: string;
  ciphertext: string;
};

const isBrowser = () => typeof window !== "undefined";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function createMcpEncryptionKey(): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto API is unavailable in this browser.");
  }
  return globalThis.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptJsonWithKey(
  key: CryptoKey,
  value: unknown,
): Promise<EncryptedPayload> {
  const iv = globalThis.crypto.getRandomValues(
    new Uint8Array(AES_GCM_IV_BYTES),
  );
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext,
  );
  return {
    version: 1,
    algorithm: "AES-GCM",
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptJsonWithKey<T>(
  key: CryptoKey,
  payload: EncryptedPayload,
): Promise<T> {
  if (
    !payload ||
    payload.version !== 1 ||
    payload.algorithm !== "AES-GCM" ||
    typeof payload.iv !== "string" ||
    typeof payload.ciphertext !== "string"
  ) {
    throw new Error("Unsupported encrypted MCP storage payload.");
  }
  const iv = base64ToBytes(payload.iv);
  const ciphertext = base64ToBytes(payload.ciphertext);
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext,
  );
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

function openVaultDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof globalThis.indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }

    const request = globalThis.indexedDB.open(MCP_VAULT_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MCP_VAULT_STORE_NAME)) {
        db.createObjectStore(MCP_VAULT_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error ??
          new Error("Could not open the local MCP encryption key store."),
      );
  });
}

async function readVaultKey(db: IDBDatabase): Promise<CryptoKey | null> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MCP_VAULT_STORE_NAME, "readonly");
    const request = transaction.objectStore(MCP_VAULT_STORE_NAME).get(
      MCP_VAULT_KEY_ID,
    );
    request.onsuccess = () => {
      const result = request.result as CryptoKey | undefined;
      resolve(result ?? null);
    };
    request.onerror = () =>
      reject(
        request.error ?? new Error("Could not read the local MCP key."),
      );
  });
}

async function writeVaultKey(db: IDBDatabase, key: CryptoKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MCP_VAULT_STORE_NAME, "readwrite");
    transaction.objectStore(MCP_VAULT_STORE_NAME).put(key, MCP_VAULT_KEY_ID);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(
        transaction.error ?? new Error("Could not store the local MCP key."),
      );
    transaction.onabort = () =>
      reject(
        transaction.error ?? new Error("Storing the local MCP key was aborted."),
      );
  });
}

/**
 * Returns a non-extractable AES-GCM-256 key stored in IndexedDB. The raw key
 * material never leaves the browser's WebCrypto implementation and is not
 * written to localStorage.
 */
export async function getOrCreateMcpVaultKey(): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto API is unavailable in this browser.");
  }

  const db = await openVaultDatabase();
  try {
    const existing = await readVaultKey(db);
    if (existing) {
      return existing;
    }
    const created = await createMcpEncryptionKey();
    await writeVaultKey(db, created);
    return created;
  } finally {
    db.close();
  }
}

export async function saveEncryptedServers(
  servers: McpServerConfig[],
): Promise<void> {
  if (!isBrowser()) return;
  const key = await getOrCreateMcpVaultKey();
  const payload = await encryptJsonWithKey(key, sanitizeStoredServers(servers));
  window.localStorage.setItem(MCP_STORAGE_KEY, JSON.stringify(payload));
}

export async function loadEncryptedServers(): Promise<McpServerConfig[]> {
  if (!isBrowser()) return [];
  const raw = window.localStorage.getItem(MCP_STORAGE_KEY);
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Stored MCP configuration is corrupted.");
  }

  const key = await getOrCreateMcpVaultKey();
  const decrypted = await decryptJsonWithKey<unknown>(
    key,
    parsed as EncryptedPayload,
  );
  return sanitizeStoredServers(decrypted);
}

export function clearEncryptedServersForTests(): void {
  if (!isBrowser()) return;
  window.localStorage.removeItem(MCP_STORAGE_KEY);
}
