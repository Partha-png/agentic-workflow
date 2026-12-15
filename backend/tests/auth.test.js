import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";

const accessTokenSecret = "test-access-secret-that-is-long-enough-32chars";
const database = { users: [], refreshTokens: [], nextId: 1 };
let apiServer;
let apiBaseUrl;

function findUser(where) {
  return database.users.find((user) =>
    (where.id && user.id === where.id) || (where.email && user.email === where.email),
  ) || null;
}

function createMemoryPrisma() {
  const prisma = {
    user: {
      findUnique: async ({ where, select }) => {
        const user = findUser(where);
        if (!user || !select) return user;
        return Object.fromEntries(Object.keys(select).map((key) => [key, user[key]]));
      },
      create: async ({ data }) => {
        if (findUser({ email: data.email })) {
          const error = new Error("Unique constraint failed");
          error.code = "P2002";
          throw error;
        }
        const user = {
          id: `user-${database.nextId++}`,
          role: "USER",
          createdAt: new Date(),
          ...data,
        };
        database.users.push(user);
        return user;
      },
    },
    refreshToken: {
      create: async ({ data }) => {
        const token = {
          id: `refresh-${database.nextId++}`,
          revokedAt: null,
          createdAt: new Date(),
          ...data,
        };
        database.refreshTokens.push(token);
        return token;
      },
      findUnique: async ({ where, include }) => {
        const token = database.refreshTokens.find((item) => item.tokenHash === where.tokenHash);
        if (!token) return null;
        return include?.user ? { ...token, user: findUser({ id: token.userId }) } : token;
      },
      updateMany: async ({ where, data }) => {
        const matchingTokens = database.refreshTokens.filter((token) => {
          const matchesId = !where.id || token.id === where.id;
          const matchesHash = !where.tokenHash || token.tokenHash === where.tokenHash;
          const matchesRevocation = !("revokedAt" in where) || token.revokedAt === where.revokedAt;
          const matchesExpiry = !where.expiresAt?.gt || token.expiresAt > where.expiresAt.gt;
          return matchesId && matchesHash && matchesRevocation && matchesExpiry;
        });
        for (const token of matchingTokens) Object.assign(token, data);
        return { count: matchingTokens.length };
      },
    },
    $transaction: async (callback) => callback(prisma),
  };
  return prisma;
}

function cookiePair(response) {
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, "expected the response to set a refresh cookie");
  return setCookie.split(";")[0];
}

before(async () => {
  const prisma = createMemoryPrisma();
  const redisClient = { ping: async () => "PONG" };
  const app = createApp({
    prisma,
    redisClient,
    aiEngineUrl: "http://127.0.0.1:1",
    accessTokenSecret,
  });
  apiServer = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => apiServer.once("listening", resolve));
  apiBaseUrl = `http://127.0.0.1:${apiServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => apiServer.close(resolve));
});

test("registration, login, protected profile, refresh rotation, and logout work", async () => {
  const unauthenticatedResponse = await fetch(`${apiBaseUrl}/api/v1/users/me`);
  assert.equal(unauthenticatedResponse.status, 401);

  const invalidResponse = await fetch(`${apiBaseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Test", email: "bad-email", password: "short" }),
  });
  assert.equal(invalidResponse.status, 400);

  const registerResponse = await fetch(`${apiBaseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Test User", email: "TEST@example.com", password: "correct-horse-42" }),
  });
  assert.equal(registerResponse.status, 201);
  const registerBody = await registerResponse.json();
  assert.equal(registerBody.data.user.email, "test@example.com");
  assert.equal("passwordHash" in registerBody.data.user, false);
  const accessToken = registerBody.data.accessToken;
  const firstRefreshCookie = cookiePair(registerResponse);

  const profileResponse = await fetch(`${apiBaseUrl}/api/v1/users/me`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  assert.equal(profileResponse.status, 200);
  assert.equal((await profileResponse.json()).data.user.email, "test@example.com");

  const duplicateResponse = await fetch(`${apiBaseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Another", email: "test@example.com", password: "correct-horse-42" }),
  });
  assert.equal(duplicateResponse.status, 409);

  const loginResponse = await fetch(`${apiBaseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "test@example.com", password: "correct-horse-42" }),
  });
  assert.equal(loginResponse.status, 200);

  const badLoginResponse = await fetch(`${apiBaseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "test@example.com", password: "wrong-password" }),
  });
  assert.equal(badLoginResponse.status, 401);

  const refreshResponse = await fetch(`${apiBaseUrl}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { cookie: firstRefreshCookie },
  });
  assert.equal(refreshResponse.status, 200);
  const secondRefreshCookie = cookiePair(refreshResponse);

  const reusedCookieResponse = await fetch(`${apiBaseUrl}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { cookie: firstRefreshCookie },
  });
  assert.equal(reusedCookieResponse.status, 401);

  const logoutResponse = await fetch(`${apiBaseUrl}/api/v1/auth/logout`, {
    method: "POST",
    headers: { cookie: secondRefreshCookie },
  });
  assert.equal(logoutResponse.status, 200);

  const afterLogoutResponse = await fetch(`${apiBaseUrl}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { cookie: secondRefreshCookie },
  });
  assert.equal(afterLogoutResponse.status, 401);
});
