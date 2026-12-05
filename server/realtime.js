/*
 * Socket.IO realtime layer.
 *
 * Authentication happens in the handshake middleware and uses the SAME
 * server-side session as the REST API: the `clisus_session` cookie is hashed
 * and looked up in `sessions` (expiry checked). The client never sends a user
 * id — the room it joins is derived from the session row, so a forged payload
 * cannot subscribe an attacker to another account's feed.
 *
 * Rooms are per account: `user:<company id>`. Notifications are emitted only
 * to those rooms, never broadcast. Revoked/suspended accounts are refused at
 * handshake (and again on every reconnect, because the middleware re-runs).
 */
import { Server } from "socket.io";

let io = null;

export const userRoom = (userId) => `user:${userId}`;

function parseCookieHeader(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[key] = part.slice(i + 1).trim();
    }
  }
  return out;
}

// Same-origin only: Engine.IO's `allowRequest` gate. Browsers always send
// Origin; non-browser clients may omit it (the session cookie still decides).
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/**
 * Attach Socket.IO to the HTTP server. Safe to call once per process.
 * @param {import("node:http").Server} httpServer
 * @param {{ pool: import("pg").Pool, sha256: (s: string) => string, now: () => number }} deps
 */
export function initRealtime(httpServer, { pool, sha256, now }) {
  io = new Server(httpServer, {
    serveClient: false,
    // Bounded frames: the protocol only carries small notification payloads.
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 25_000,
    pingTimeout: 20_000,
    // A short blip keeps the socket id and its rooms, so events emitted while
    // the network hiccups are replayed by the client's own refresh on connect.
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000, skipMiddlewares: false },
    allowRequest: (req, callback) => callback(null, sameOrigin(req)),
  });

  io.use(async (socket, next) => {
    try {
      const token = parseCookieHeader(socket.request?.headers?.cookie)["clisus_session"];
      if (!token) return next(new Error("unauthorized"));
      const { rows } = await pool.query(
        `SELECT c.id, c.role, c.suspended
         FROM sessions s JOIN companies c ON c.id = s.company_id
         WHERE s.token_hash = $1 AND s.expires_at > $2`,
        [sha256(token), now()]
      );
      const company = rows[0];
      if (!company) return next(new Error("unauthorized"));
      if (company.suspended) return next(new Error("account_suspended"));
      socket.data.companyId = company.id;
      socket.data.role = company.role;
      next();
    } catch (err) {
      // Never leak internals over the handshake.
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    socket.join(userRoom(socket.data.companyId));
    // The client refetches on every (re)connect, closing the gap for events
    // that were persisted while this socket was offline.
    socket.emit("realtime:ready", { userId: socket.data.companyId });
  });

  return io;
}

/** Emit one event to a single authenticated account (all its open tabs). */
export function emitToUser(userId, event, payload) {
  if (!io || !userId) return false;
  io.to(userRoom(userId)).emit(event, payload);
  return true;
}

/** Emit the same event to several recipients. */
export function emitToUsers(userIds, event, payload) {
  for (const userId of [...new Set((userIds || []).filter(Boolean))]) {
    emitToUser(userId, event, payload);
  }
}

export function isRealtimeReady() {
  return !!io;
}

/** Test/teardown helper: detach the singleton so a new server can bind. */
export async function closeRealtime() {
  if (!io) return;
  const current = io;
  io = null;
  await current.close();
}
