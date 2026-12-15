import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";

let aiServer;
let apiServer;
let apiBaseUrl;

before(async () => {
  aiServer = createServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
  });
  await new Promise((resolve) => aiServer.listen(0, "127.0.0.1", resolve));
  const aiPort = aiServer.address().port;

  const prisma = { $queryRaw: async () => [{ result: 1 }] };
  const redisClient = { ping: async () => "PONG" };
  const app = createApp({
    prisma,
    redisClient,
    aiEngineUrl: `http://127.0.0.1:${aiPort}`,
    accessTokenSecret: "test-access-secret-that-is-long-enough-32chars",
  });

  apiServer = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => apiServer.once("listening", resolve));
  apiBaseUrl = `http://127.0.0.1:${apiServer.address().port}`;
});

after(async () => {
  await Promise.all([
    new Promise((resolve) => apiServer.close(resolve)),
    new Promise((resolve) => aiServer.close(resolve)),
  ]);
});

test("health is live and readiness checks PostgreSQL, Redis, and the AI engine", async () => {
  const healthResponse = await fetch(`${apiBaseUrl}/health`);
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), {
    success: true,
    data: { status: "ok" },
  });

  const readyResponse = await fetch(`${apiBaseUrl}/ready`);
  assert.equal(readyResponse.status, 200);
  assert.deepEqual(await readyResponse.json(), {
    success: true,
    data: {
      status: "ready",
      checks: { postgres: "ok", redis: "ok", aiEngine: "ok" },
    },
  });
});
