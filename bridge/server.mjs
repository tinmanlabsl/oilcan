import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { URL } from "node:url";

const DEFAULT_WORKSPACE = path.join(os.homedir(), ".openclaw", "workspace");
const DEFAULT_EVENTS_PATH = path.join(DEFAULT_WORKSPACE, "tinman-events.jsonl");

const ALLOW_LAN = process.env.OILCAN_ALLOW_LAN === "1";
const HOST =
  process.env.OILCAN_BRIDGE_HOST || (ALLOW_LAN ? "0.0.0.0" : "127.0.0.1");
const PREFERRED_PORT = Number(process.env.OILCAN_BRIDGE_PORT || 8123);
const AUTO_PORT = process.env.OILCAN_BRIDGE_AUTOPORT !== "0";
const PORT_SCAN_LIMIT = Math.max(
  0,
  Number(process.env.OILCAN_BRIDGE_PORT_SCAN_LIMIT || 20),
);
const EVENTS_PATH =
  process.env.OILCAN_EVENTS_PATH ||
  (process.env.OPENCLAW_WORKSPACE
    ? path.join(process.env.OPENCLAW_WORKSPACE, "tinman-events.jsonl")
    : DEFAULT_EVENTS_PATH);

const SNAPSHOT_LINES = Number(process.env.OILCAN_SNAPSHOT_LINES || 200);
const POLL_MS = Number(process.env.OILCAN_POLL_MS || 500);
const KEEPALIVE_MS = Number(process.env.OILCAN_KEEPALIVE_MS || 15000);

const USER_ALLOWED_ORIGINS = String(process.env.OILCAN_ALLOWED_ORIGIN || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const REQUIRE_TOKEN = process.env.OILCAN_REQUIRE_TOKEN === "1" || ALLOW_LAN;
const ENV_TOKEN = String(process.env.OILCAN_BRIDGE_TOKEN || "").trim();
const ACCESS_TOKEN = ENV_TOKEN;
if (REQUIRE_TOKEN && !ACCESS_TOKEN)
  throw Error("Set OILCAN_BRIDGE_TOKEN before starting");
let ACTIVE_PORT = Number.isFinite(PREFERRED_PORT) ? PREFERRED_PORT : 8123;

function isLoopbackHost(host) {
  const h = String(host || "")
    .trim()
    .toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

if (!ALLOW_LAN && !isLoopbackHost(HOST)) {
  // eslint-disable-next-line no-console
  console.error(
    "Refusing non-loopback host without OILCAN_ALLOW_LAN=1. Set OILCAN_ALLOW_LAN=1 to expose bridge on LAN.",
  );
  process.exit(1);
}

function parseOriginHostname(origin) {
  try {
    const u = new URL(origin);
    return String(u.hostname || "").toLowerCase();
  } catch {
    return null;
  }
}

function isLoopbackOrigin(origin) {
  const host = parseOriginHostname(origin);
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  );
}

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (USER_ALLOWED_ORIGINS.length > 0)
    return USER_ALLOWED_ORIGINS.includes(origin);
  if (ALLOW_LAN) return false;
  return isLoopbackOrigin(origin);
}

function setCors(req, res) {
  const origin =
    typeof req.headers.origin === "string" ? req.headers.origin : "";
  if (origin && !isOriginAllowed(origin)) return false;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Oilcan-Token",
  );
  return true;
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function sseHeaders(res) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  // Disable proxy buffering if present.
  res.setHeader("X-Accel-Buffering", "no");
}

function snapshot(res, filePath, maxLines) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const stat = fs.fstatSync(fd);
    if (!stat.isFile())
      return sendJson(res, 404, { error: "Source unavailable" });
    if (stat.size > 8388608)
      return sendJson(res, 413, { error: "Snapshot exceeds 8 MiB" });
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = fs.readSync(
        fd,
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (!read)
        return sendJson(res, 409, { error: "Source changed during snapshot" });
      offset += read;
    }
    const complete = bytes.lastIndexOf(10) + 1;
    const lines = [];
    let start = 0;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    while (start < complete) {
      const end = bytes.indexOf(10, start);
      if (end - start > 131072)
        return sendJson(res, 413, { error: "Oversized event" });
      try {
        const line = decoder.decode(bytes.subarray(start, end)).trim();
        if (line) {
          JSON.parse(line);
          lines.push(line);
        }
      } catch {
        return sendJson(res, 422, { error: "Malformed event", offset: start });
      }
      start = end + 1;
    }
    if (bytes.length - complete > 131072)
      return sendJson(res, 413, { error: "Unterminated event exceeds limit" });
    return sendJson(res, 200, {
      lines: lines.slice(-maxLines),
      partial: complete !== bytes.length,
      truncated: lines.length > maxLines,
      total: lines.length,
    });
  } catch (error) {
    return sendJson(res, error.code === "ENOENT" ? 404 : 503, {
      error: "Source unavailable",
    });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function getRequestToken(req, u) {
  const headerToken =
    typeof req.headers["x-oilcan-token"] === "string"
      ? req.headers["x-oilcan-token"].trim()
      : "";
  if (headerToken) return headerToken;

  const auth =
    typeof req.headers.authorization === "string"
      ? req.headers.authorization
      : "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return "";
}

function isAuthorized(req, u) {
  if (!REQUIRE_TOKEN && !ACCESS_TOKEN) return true;
  const token = getRequestToken(req, u);
  return token.length > 0 && token === ACCESS_TOKEN;
}

function startEventStream(res, filePath) {
  sseHeaders(res);
  res.flushHeaders();
  let offset = 0,
    identity,
    buffer = Buffer.alloc(0),
    blocked = false,
    previousState = "";
  const stop = (reason) => {
    if (!res.writableEnded)
      res.end("event: status\ndata: " + JSON.stringify({ reason }) + "\n\n");
  };
  function poll() {
    if (blocked || res.destroyed || res.writableEnded) return;
    let fd;
    try {
      fd = fs.openSync(filePath, "r");
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return stop("Source unavailable");
      const key = st.dev + ":" + st.ino;
      if (identity && (identity !== key || st.size < offset))
        return stop(
          "Source rotated or truncated. Reconnect for a fresh snapshot.",
        );
      if (st.size > 8388608)
        return stop("Snapshot exceeds 8 MiB retention. Rotate the source.");
      identity = key;
      const length = buffer.includes(10)
        ? 0
        : Math.min(st.size - offset, 65536);
      if (length) {
        const chunk = Buffer.alloc(length);
        const n = fs.readSync(fd, chunk, 0, length, offset);
        offset += n;
        buffer = Buffer.concat([buffer, chunk.subarray(0, n)]);
      }
      let end;
      while ((end = buffer.indexOf(10)) >= 0) {
        if (end > 131072) return stop("Oversized event");
        let line;
        try {
          line = new TextDecoder("utf-8", { fatal: true })
            .decode(buffer.subarray(0, end))
            .trim();
        } catch {
          return stop("Invalid UTF-8 at byte " + (offset - buffer.length));
        }
        buffer = buffer.subarray(end + 1);
        if (!line) continue;
        try {
          JSON.parse(line);
        } catch {
          return stop("Malformed event at byte " + (offset - buffer.length));
        }
        if (
          !res.write(
            "id: " +
              identity +
              ":" +
              (offset - buffer.length) +
              "\ndata: " +
              line +
              "\n\n",
          )
        ) {
          blocked = true;
          res.once("drain", () => {
            ((blocked = false), (previousState = ""));
          });
          return;
        }
      }
      if (buffer.length > 131072)
        return stop("Unterminated event exceeds limit");
      const state = buffer.length ? "partial" : offset ? "ready" : "waiting";
      if (state !== previousState) {
        res.write(": " + state + "\n\n");
        previousState = state;
      }
    } catch (error) {
      stop(
        error.code === "EACCES" ? "Source unauthorized" : "Source unavailable",
      );
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  const timer = setInterval(poll, POLL_MS);
  const keepalive = setInterval(() => {
    if (!blocked) res.write(": keepalive\n\n");
  }, KEEPALIVE_MS);
  res.on("close", () => {
    clearInterval(timer);
    clearInterval(keepalive);
  });
  poll();
}

const server = http.createServer((req, res) => {
  if (!req.url) return sendJson(res, 400, { error: "missing url" });
  const u = new URL(req.url, "http://127.0.0.1");

  if (!setCors(req, res)) {
    return sendJson(res, 403, { error: "origin not allowed" });
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }

  if (u.pathname === "/health") {
    const canSeeDetails = isAuthorized(req, u);
    return sendJson(res, 200, {
      ok: true,
      now: new Date().toISOString(),
      auth_required: Boolean(ACCESS_TOKEN),
      lan_mode: ALLOW_LAN,
      host: HOST,
      port: ACTIVE_PORT,
      events_path: canSeeDetails ? EVENTS_PATH : undefined,
    });
  }

  if (!isAuthorized(req, u)) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="oilcan-bridge"');
    return sendJson(res, 401, { error: "unauthorized" });
  }

  if (u.pathname === "/snapshot") {
    const n = Math.max(
      1,
      Math.min(2000, Number(u.searchParams.get("n") || SNAPSHOT_LINES)),
    );
    if (!Number.isInteger(n))
      return sendJson(res, 400, { error: "Invalid limit" });
    return snapshot(res, EVENTS_PATH, n);
  }

  if (u.pathname === "/events") {
    if (req.headers["last-event-id"])
      return sendJson(res, 409, {
        error: "Reset required. Request a fresh snapshot.",
      });
    return startEventStream(res, EVENTS_PATH);
  }

  return sendJson(res, 404, { error: "not found" });
});

function printStartupBanner() {
  console.log("oilcan-bridge listening on http://" + HOST + ":" + ACTIVE_PORT);
}

server.on("listening", () => {
  const addr = server.address();
  if (addr && typeof addr === "object" && typeof addr.port === "number") {
    ACTIVE_PORT = addr.port;
  }
  printStartupBanner();
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE" && AUTO_PORT) {
    const maxPort = PREFERRED_PORT + PORT_SCAN_LIMIT;
    if (ACTIVE_PORT < maxPort) {
      const nextPort = ACTIVE_PORT + 1;
      // eslint-disable-next-line no-console
      console.log(`port ${ACTIVE_PORT} is busy, retrying on ${nextPort}...`);
      ACTIVE_PORT = nextPort;
      setTimeout(() => {
        server.listen(ACTIVE_PORT, HOST);
      }, 25);
      return;
    }
  }
  // eslint-disable-next-line no-console
  console.error(
    `Failed to start oilcan-bridge on ${HOST}:${ACTIVE_PORT} (${err?.code || "unknown error"}).`,
  );
  process.exit(1);
});

server.listen(ACTIVE_PORT, HOST);
