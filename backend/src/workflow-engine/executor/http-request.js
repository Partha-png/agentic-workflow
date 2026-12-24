import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_REDIRECTS = 3;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function isPublicIpv4(address) {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2) || (b === 88 && c === 99))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function isPublicIpv6(address) {
  const normalized = address.toLowerCase().split("%")[0];
  const firstGroup = Number.parseInt(normalized.split(":")[0] || "0", 16);
  if (!Number.isInteger(firstGroup) || firstGroup < 0x2000 || firstGroup > 0x3fff) return false;
  if (normalized.startsWith("2001:db8:") || normalized.startsWith("2001:0:") || normalized.startsWith("2002:")) return false;
  return true;
}

function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family === 6) return isPublicIpv6(address);
  return false;
}

function rejectUnsafeHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || isIP(host)) throw new Error("HTTP integration URLs must use a public DNS hostname");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test")) {
    throw new Error("HTTP integration cannot call local or internal hosts");
  }
}

async function assertSafeUrl(value, timeoutMs) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("HTTP integration URL is invalid");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("HTTP integration only supports HTTP and HTTPS URLs");
  if (url.username || url.password) throw new Error("HTTP integration URLs cannot contain credentials");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Error("HTTP integration only supports ports 80 and 443");
  rejectUnsafeHostname(url.hostname);

  let records;
  let dnsTimer;
  try {
    records = await Promise.race([
      lookup(url.hostname, { all: true, verbatim: true }),
      new Promise((_resolve, reject) => {
        dnsTimer = setTimeout(() => reject(new Error("DNS lookup timed out")), timeoutMs);
        dnsTimer.unref?.();
      }),
    ]);
  } catch {
    throw new Error("HTTP integration hostname could not be resolved before the request timeout");
  } finally {
    clearTimeout(dnsTimer);
  }
  if (records.length === 0 || records.some((record) => !isPublicAddress(record.address))) {
    throw new Error("HTTP integration cannot call private or reserved network addresses");
  }
  return { url, address: records.find((record) => record.family === 4) || records[0] };
}

function readPath(value, path) {
  let current = value;
  for (const part of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

function interpolateString(value, input, context, encodeValues = false) {
  return value.replace(/\{\{\s*(input(?:\.[\w-]+)*|execution\.id)\s*\}\}/g, (_match, path) => {
    const resolved = path === "execution.id" ? context.executionId : readPath(input, path.slice("input.".length));
    if (resolved === undefined || resolved === null) throw new Error(`HTTP integration template value ${path} is missing`);
    const text = typeof resolved === "string" ? resolved : JSON.stringify(resolved);
    return encodeValues ? encodeURIComponent(text) : text;
  });
}

function interpolateValue(value, input, context) {
  if (typeof value === "string") return interpolateString(value, input, context);
  if (Array.isArray(value)) return value.map((item) => interpolateValue(item, input, context));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, interpolateValue(item, input, context)]));
  }
  return value;
}

function sendRequest(url, { method, headers, body, timeoutMs, address }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const resolveOnce = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const rejectOnce = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const transport = url.protocol === "https:" ? httpsRequest : httpRequest;
    const request = transport(url, {
      method,
      headers,
      lookup: (_hostname, options, callback) => {
        if (options?.all) {
          callback(null, [address]);
          return;
        }
        callback(null, address.address, address.family);
      },
      ...(url.protocol === "https:" ? { servername: url.hostname } : {}),
    }, (response) => {
      const chunks = [];
      let total = 0;
      response.on("data", (chunk) => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          const error = new Error("HTTP integration response exceeded the 1 MB limit");
          response.destroy();
          request.destroy();
          rejectOnce(error);
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolveOnce({
        status: response.statusCode || 502,
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
      response.on("error", rejectOnce);
    });
    const deadline = setTimeout(() => request.destroy(new Error("HTTP integration request timed out")), timeoutMs);
    deadline.unref?.();
    request.once("close", () => clearTimeout(deadline));
    request.setTimeout(timeoutMs, () => request.destroy(new Error("HTTP integration request timed out")));
    request.on("error", rejectOnce);
    request.end(body);
  });
}

function parseBody(text, contentType) {
  if (!text) return null;
  if (contentType?.toLowerCase().includes("json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export async function executeHttpRequest(node, input, context, hooks = {}) {
  const config = node.config || {};
  const method = (config.method || "GET").toUpperCase();
  const urlText = interpolateString(config.url, input, context, true);
  let currentUrl;
  try {
    currentUrl = new URL(urlText);
  } catch {
    throw new Error("HTTP integration URL is invalid");
  }
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(100, Number(config.timeoutMs) || DEFAULT_TIMEOUT_MS));
  const interpolatedHeaders = interpolateValue(config.headers || {}, input, context);
  const headers = new Headers({ ...interpolatedHeaders, ...(hooks.credentialHeaders || {}) });
  if (!headers.has("x-request-id")) headers.set("x-request-id", context.requestId || context.executionId);
  if (!headers.has("x-execution-id")) headers.set("x-execution-id", context.executionId);
  const hasExplicitBody = Object.hasOwn(config, "body");
  const bodyValue = hasExplicitBody ? interpolateValue(config.body, input, context) : (["POST", "PUT", "PATCH", "DELETE"].includes(method) ? input : undefined);

  if (["GET", "HEAD"].includes(method) && bodyValue !== undefined) throw new Error(`${method} HTTP integration requests cannot have a body`);
  if (bodyValue !== undefined && !headers.has("content-type")) {
    headers.set("content-type", typeof bodyValue === "string" ? "text/plain; charset=utf-8" : "application/json");
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !headers.has("idempotency-key")) {
    headers.set("idempotency-key", `${context.executionId}:${node.id}`);
  }

  const requestBody = bodyValue === undefined
    ? undefined
    : typeof bodyValue === "string" ? bodyValue : JSON.stringify(bodyValue);
  if (requestBody !== undefined && Buffer.byteLength(requestBody) > MAX_RESPONSE_BYTES) {
    throw new Error("HTTP integration request body exceeded the 1 MB limit");
  }
  const startedAt = Date.now();
  const requestHeaders = Object.fromEntries(headers.entries());
  if (!headers.has("accept-encoding")) requestHeaders["accept-encoding"] = "identity";
  let response;

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const remainingTimeoutMs = timeoutMs - (Date.now() - startedAt);
    if (remainingTimeoutMs <= 0) throw new Error("HTTP integration request timed out");
    const safeTarget = await assertSafeUrl(currentUrl.href, remainingTimeoutMs);
    response = await sendRequest(safeTarget.url, {
      method,
      headers: requestHeaders,
      body: requestBody,
      timeoutMs: remainingTimeoutMs,
      address: safeTarget.address,
    });

    const location = response.headers.location;
    if (!REDIRECT_CODES.has(response.status) || !location || method !== "GET" || redirectCount === MAX_REDIRECTS) break;
    const nextUrl = new URL(location, currentUrl);
    if (nextUrl.origin !== currentUrl.origin) break;
    currentUrl = nextUrl;
  }

  const contentType = String(response.headers["content-type"] || "");
  const result = {
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    contentType,
    durationMs: Date.now() - startedAt,
    body: parseBody(response.body, contentType),
  };
  await hooks.log?.(node.id, result.ok ? "info" : "warn", `HTTP ${method} ${currentUrl.origin} returned ${response.status} in ${result.durationMs} ms`);
  return result;
}
