import type { FunctionDeclaration } from "@google/genai";
import type { McpToolDeclaration } from "./types";

function isSchemaRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Inlines local `#/$defs/...` and `#/definitions/...` JSON Schema references
 * with cycle protection, strips `$schema`, and enforces an object root so
 * third-party MCP tool schemas work cleanly with Gemini Live's
 * `parametersJsonSchema`.
 */
export function sanitizeParametersJsonSchema(
  input: unknown,
): Record<string, unknown> {
  if (!isSchemaRecord(input)) {
    return { type: "object", properties: {} };
  }

  const rootDefs: Record<string, unknown> = {
    ...(isSchemaRecord(input.$defs) ? input.$defs : {}),
    ...(isSchemaRecord(input.definitions) ? input.definitions : {}),
  };

  const resolveNode = (node: unknown, seenRefs: Set<string>): unknown => {
    if (Array.isArray(node)) {
      return node.map((item) => resolveNode(item, seenRefs));
    }
    if (!isSchemaRecord(node)) {
      return node;
    }

    if (typeof node.$ref === "string") {
      const match = /^#\/(?:\$defs|definitions)\/(.+)$/.exec(node.$ref);
      const refKey = match?.[1]?.replace(/~1/g, "/").replace(/~0/g, "~");
      if (refKey && refKey in rootDefs && !seenRefs.has(refKey)) {
        const nextSeen = new Set(seenRefs);
        nextSeen.add(refKey);
        const resolvedTarget = resolveNode(rootDefs[refKey], nextSeen);
        const siblings: Record<string, unknown> = { ...node };
        delete siblings.$ref;
        const resolvedSiblings = resolveNode(siblings, seenRefs);
        if (
          isSchemaRecord(resolvedTarget) &&
          isSchemaRecord(resolvedSiblings)
        ) {
          return { ...resolvedTarget, ...resolvedSiblings };
        }
        return resolvedTarget;
      }
    }

    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === "$schema") continue;
      out[key] = resolveNode(value, seenRefs);
    }
    return out;
  };

  const hasRemainingLocalRef = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(hasRemainingLocalRef);
    if (!isSchemaRecord(node)) return false;
    if (
      typeof node.$ref === "string" &&
      /^#\/(?:\$defs|definitions)\//.test(node.$ref)
    ) {
      return true;
    }
    return Object.values(node).some(hasRemainingLocalRef);
  };

  const resolved = resolveNode(input, new Set<string>());
  const schema = isSchemaRecord(resolved) ? { ...resolved } : {};

  if (!hasRemainingLocalRef(schema)) {
    delete schema.$defs;
    delete schema.definitions;
  }

  if (schema.type !== "object") {
    schema.type = "object";
  }
  if (!isSchemaRecord(schema.properties)) {
    schema.properties = {};
  }

  return schema;
}

export function mcpToolsToGeminiDeclarations(
  tools: McpToolDeclaration[],
): FunctionDeclaration[] {
  return tools.map((tool) => {
    let safeName = tool.name.replace(/[^a-zA-Z0-9_.:-]/g, "_");
    if (!/^[a-zA-Z_]/.test(safeName)) {
      safeName = `_${safeName}`;
    }
    if (safeName.length > 64) {
      safeName = safeName.slice(0, 64);
    }
    return {
      name: safeName,
      description: tool.description,
      parametersJsonSchema: sanitizeParametersJsonSchema(tool.inputSchema),
    };
  });
}
