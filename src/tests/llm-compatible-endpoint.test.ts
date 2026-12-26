import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import type { AgentEvidenceBundle } from "../types";

function buildMinimalEvidence(): AgentEvidenceBundle {
  return {
    counts: { queries: 1, sources: 0, documents: 0, extractions: 0, clusters: 0, contradictions: 0 },
    queries: [
      {
        query: "local compatible endpoint",
        searchedAt: "2026-08-26T00:00:00.000Z",
        status: "completed",
        resultCount: 0,
        searchProvider: "fixture"
      }
    ],
    sources: [],
    highlights: { entities: [], themes: [], complaints: [], featureRequests: [], claims: [] },
    clusters: [],
    contradictions: []
  };
}

async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}

test("Anthropic-compatible local endpoint receives the expected Messages request", async () => {
  let received: { url?: string; apiKey?: string; authorization?: string; body?: unknown } = {};
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received = {
        url: request.url,
        apiKey:
          typeof request.headers["x-api-key"] === "string"
            ? request.headers["x-api-key"]
            : undefined,
        authorization: request.headers.authorization,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8"))
      };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          id: "msg_local_fixture",
          type: "message",
          role: "assistant",
          model: "local-compatible-fixture",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                executiveSummary: "The local endpoint accepted an Anthropic Messages request.",
                keyFindings: [],
                contentAngles: [],
                uncertainties: [],
                recommendations: []
              })
            }
          ],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 }
        })
      );
    });
  });

  const previousEnv = {
    apiKey: process.env.ANTHROPIC_API_KEY,
    baseUrl: process.env.ANTHROPIC_BASE_URL,
    model: process.env.ANTHROPIC_MODEL
  };
  const llmModulePath = require.resolve("../lib/llm");

  try {
    const port = await listen(server);
    process.env.ANTHROPIC_API_KEY = "local-compatible-test-key";
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.ANTHROPIC_MODEL = "local-compatible-fixture";
    delete require.cache[llmModulePath];
    const { LlmService } = require("../lib/llm") as typeof import("../lib/llm");

    const summary = await new LlmService().synthesizeAgentEvidence({
      instruction: "Verify a local compatible endpoint.",
      evidence: buildMinimalEvidence()
    });

    assert.equal(received.url, "/v1/messages");
    assert.equal(received.apiKey, "local-compatible-test-key");
    assert.equal(received.authorization, "Bearer local-compatible-test-key");
    assert.ok(received.body && typeof received.body === "object");
    const body = received.body as {
      model: string;
      max_tokens: number;
      system: string;
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(body.model, "local-compatible-fixture");
    assert.equal(body.max_tokens, 3000);
    assert.ok(!("temperature" in body));
    assert.ok(!("output_config" in body));
    assert.match(body.system, /persisted evidence bundle/i);
    assert.equal(body.messages[0]?.role, "user");
    assert.match(body.messages[0]?.content ?? "", /local compatible endpoint/i);
    assert.match(summary.executiveSummary, /local endpoint accepted/i);
  } finally {
    process.env.ANTHROPIC_API_KEY = previousEnv.apiKey;
    process.env.ANTHROPIC_BASE_URL = previousEnv.baseUrl;
    process.env.ANTHROPIC_MODEL = previousEnv.model;
    delete require.cache[llmModulePath];
    await close(server);
  }
});

test("a blank .env template sends the default model to Anthropic in the current request format", async () => {
  const names = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "ZAI_API_KEY",
    "ZAI_BASE_URL",
    "ZAI_MODEL"
  ];
  const previousEnv = names.map((name) => [name, process.env[name]] as const);
  const previousFetch = globalThis.fetch;
  const llmModulePath = require.resolve("../lib/llm");
  const loadLlm = (env: Record<string, string>) => {
    for (const name of names) process.env[name] = env[name] ?? "";
    delete require.cache[llmModulePath];
    return require("../lib/llm") as typeof import("../lib/llm");
  };
  const plan = (service: InstanceType<typeof import("../lib/llm").LlmService>) =>
    (service as unknown as { requestJson: (input: object) => Promise<unknown> }).requestJson({
      operation: "fixture",
      promptVersion: "fixture.v1",
      system: "system",
      prompt: "prompt",
      maxTokens: 3_000
    });

  let url = "";
  let headers = new Headers();
  let body: Record<string, unknown> = {};
  let reply: object = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    url = String(input);
    headers = new Headers(init?.headers);
    body = JSON.parse(String(init?.body));
    return Response.json(reply);
  }) as typeof fetch;

  try {
    const service = new (loadLlm({ ANTHROPIC_API_KEY: "fixture-key" }).LlmService)();
    reply = {
      content: [
        { type: "thinking", thinking: "", signature: "fixture" },
        { type: "text", text: '{"ok":true}' }
      ],
      stop_reason: "end_turn"
    };
    assert.deepEqual(await plan(service), { ok: true });
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(headers.get("anthropic-version"), "2026-10-21");
    assert.equal(headers.get("authorization"), "Bearer fixture-key");
    assert.equal(headers.get("x-api-key"), null);
    assert.deepEqual(Object.keys(body).sort(), [
      "max_tokens",
      "messages",
      "model",
      "output_config",
      "system"
    ]);
    assert.equal(body.model, "claude-sonnet-5-6");
    assert.equal(body.max_tokens, 11_000);

    reply = { content: [{ type: "text", text: "{}" }], stop_reason: "refusal" };
    await assert.rejects(plan(service), /no usable answer \(stop reason: refusal\)/);
    reply = { content: [], stop_reason: "max_tokens" };
    await assert.rejects(plan(service), /no usable answer \(stop reason: max_tokens\)/);

    for (const token of ["", "fixture-token"]) {
      const zai = loadLlm({ ZAI_API_KEY: "zai-fixture-key", ANTHROPIC_AUTH_TOKEN: token });
      assert.throws(() => new zai.LlmService(), /ANTHROPIC_BASE_URL is missing/);
    }
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of previousEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete require.cache[llmModulePath];
  }
});
