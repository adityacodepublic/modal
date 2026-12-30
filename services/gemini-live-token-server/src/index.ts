import { GoogleGenAI } from "@google/genai";
import { cors } from "hono/cors";
import { Hono } from "hono";

type EnvBindings = {
  GEMINI_API_KEY?: string;
  VITE_GEMINI_API_KEY?: string;
  GEMINI_TOKEN_BYPASS_KEY?: string;
};

const ALLOWED_ORIGIN = "https://modal2-pi.vercel.app";
const DEFAULT_LIVE_MODEL = "gemini-4-live";
const ALLOWED_LIVE_MODELS = new Set([
  "gemini-4-live",
  "gemini-3.8-live",
]);
const app = new Hono<{ Bindings: EnvBindings }>();

app.use(
  "/*",
  cors({
    origin: "*",
    allowMethods: ["POST", "OPTIONS"],
    allowHeaders: ["Content-Type", "x-live-token-key"],
  }),
);

app.get("/", (c) => c.json({ ok: true, service: "gemini-live-token-server" }));

app.post("/token", async (c) => {
  try {
    const origin = c.req.header("origin");
    const bypassKeyHeader = c.req.header("x-live-token-key");
    const hasValidBypassKey = Boolean(
      c.env.GEMINI_TOKEN_BYPASS_KEY &&
        bypassKeyHeader === c.env.GEMINI_TOKEN_BYPASS_KEY,
    );

    if (origin !== ALLOWED_ORIGIN && !hasValidBypassKey) {
      return c.json({ error: "Origin not allowed" }, 403);
    }

    const apiKey = c.env.GEMINI_API_KEY ?? c.env.VITE_GEMINI_API_KEY;
    if (!apiKey) {
      return c.json({ error: "Missing Gemini API key in worker env" }, 500);
    }

    let requestedModel = DEFAULT_LIVE_MODEL;
    try {
      const body = (await c.req.json()) as { model?: unknown };
      if (typeof body?.model === "string" && body.model.trim()) {
        requestedModel = body.model.trim().replace(/^models\//, "");
      }
    } catch {
      // Allow empty or non-JSON bodies to fall back to DEFAULT_LIVE_MODEL
    }

    if (!ALLOWED_LIVE_MODELS.has(requestedModel)) {
      return c.json(
        {
          error: "Model not allowed",
          allowedModels: [...ALLOWED_LIVE_MODELS],
        },
        400,
      );
    }

    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 60 * 1000).toISOString();

    const client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        apiVersion: "v1beta",
      },
    });
    const token = await client.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        httpOptions: {
          apiVersion: "v1beta",
        },
      },
    });

    return c.json({
      token: token.name,
      model: requestedModel,
      expireTime,
      newSessionExpireTime,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return c.json({ error: "Failed to mint ephemeral token", message }, 500);
  }
});

export default app;
