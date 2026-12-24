#!/usr/bin/env node
/**
 * Minimal LM Studio-compatible mock used by the AI tagging end-to-end test.
 *
 * Usage: node scripts/mock-lmstudio.mjs [port]
 * Env: MOCK_DELAY_MS=300 (per chat request), MOCK_FAIL=1 (always 500)
 *      MOCK_429_COUNT=2 (first two chat requests return 429 with Retry-After)
 */
import http from "node:http";

const port = Number(process.argv[2] || process.env.MOCK_PORT || 4599);
const delayMs = Number(process.env.MOCK_DELAY_MS || 0);
const fail = process.env.MOCK_FAIL === "1";
let rateLimitRemaining = Math.max(0, Number(process.env.MOCK_429_COUNT || 0));

const MODELS = [
  { id: "qwen-test-vl", object: "model", type: "vlm", state: "loaded" },
  { id: "qwen-test-text", object: "model", type: "llm", state: "not-loaded" },
];

function send(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("\n");
  }
  return "";
}

function hasImage(messages) {
  return messages.some(
    (m) =>
      Array.isArray(m?.content) &&
      m.content.some((part) => part?.type === "image_url" && part.image_url?.url?.startsWith("data:image/"))
  );
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);

  if (url.pathname === "/api/v0/models" && req.method === "GET") {
    return send(res, 200, { data: MODELS });
  }
  if (url.pathname === "/v1/models" && req.method === "GET") {
    return send(res, 200, {
      data: MODELS.map((m) => ({ id: m.id, object: "model" })),
    });
  }

  if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 400, { error: { message: "invalid json" } });
    }

    if (fail) {
      return send(res, 500, { error: { message: "mock failure" } });
    }
    if (rateLimitRemaining > 0) {
      rateLimitRemaining -= 1;
      return send(
        res,
        429,
        { error: { message: "Rate limit exceeded; retry after 1 seconds." } },
        { "Retry-After": "1" }
      );
    }
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = textOf(messages.find((m) => m.role === "system")?.content);
    const user = textOf(messages.find((m) => m.role === "user")?.content);
    const promptText = `${system}\n${user}`;
    const image = hasImage(messages);

    if (!body.model) {
      return send(res, 400, { error: { message: "model is required" } });
    }
    if (!image) {
      return send(res, 400, {
        error: { message: "no image_url content part supplied" },
      });
    }
    // Probe requests (from /api/ai/test) have no ALLOWED TAGS vocabulary.
    const isTagRequest = promptText.includes("ALLOWED TAGS");

    // Verify the full vocabulary is included with every tagging request.
    if (isTagRequest) {
      const vocabLines = (promptText.match(/^- .+/gm) || []).length;
      if (vocabLines < 50) {
        return send(res, 400, {
          error: { message: `vocabulary too small (${vocabLines} tags)` },
        });
      }
      if (!/showing-off/.test(promptText)) {
        return send(res, 400, {
          error: { message: "expected starter tag showing-off in vocabulary" },
        });
      }
    }

    let content;
    if (!isTagRequest) {
      content = "Blue, orange and black.";
    } else if (body.response_format) {
      content = JSON.stringify({
        tags: [
          { name: "white", confidence: 0.95 },
          { name: "small boobs", confidence: 0.9 },
          { name: "showing-off", confidence: 0.88 },
          { name: "big tits", confidence: 0.8 }, // alias of large boobs
          { name: "tatts", confidence: 0.5 }, // invalid synonym -> ignored
          { name: "not-a-real-tag", confidence: 0.99 }, // unknown -> ignored
        ],
        notes: "Mock tags for end-to-end testing.",
      });
    } else {
      content = JSON.stringify({ tags: ["white", "showing-off"], notes: "fallback" });
    }

    return send(res, 200, {
      id: `chatcmpl-mock-${Date.now()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  }

  send(res, 404, { error: { message: "not found" } });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mock-lmstudio] listening on http://127.0.0.1:${port}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
