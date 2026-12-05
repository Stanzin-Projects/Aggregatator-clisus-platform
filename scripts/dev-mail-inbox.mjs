/*
 * Development-only SMTP inbox for Clisus.
 *
 * A tiny Mailpit-style catcher: it speaks just enough SMTP to accept the OTP
 * emails the Clisus API sends through Nodemailer, so local sign-in works before
 * real provider credentials (e.g. a Gmail app password) exist in .env.
 *
 * It is NOT a bypass: the application still generates, hashes, expires and
 * verifies the code exactly as in production — this process only plays the role
 * Gmail would play, and delivers the message to `.dev-inbox/latest.eml`.
 * Never run it in production, and never point production SMTP at it.
 *
 * Usage:
 *   node scripts/dev-mail-inbox.mjs           # listens on 127.0.0.1:2525
 *   SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_SECURE=false \
 *   SMTP_USER=dev SMTP_PASS=dev npm run server
 *
 * Then read the code from `.dev-inbox/latest.eml`.
 */
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", ".dev-inbox");
const LATEST = path.join(OUT_DIR, "latest.eml");
const INDEX = path.join(OUT_DIR, "inbox.log"); // metadata only — subject/size, never the body
const PORT = Number(process.env.SINK_PORT) > 0 ? Number(process.env.SINK_PORT) : 2525;

fs.mkdirSync(OUT_DIR, { recursive: true });

const server = net.createServer((sock) => {
  sock.setEncoding("utf8");
  sock.on("error", () => {});
  let buf = "";
  let mode = "cmd"; // cmd | data
  let authStep = 0; // 0 none, 1 await username, 2 await password
  let dataLines = [];

  const reply = (s) => sock.write(s + "\r\n");

  function handleCommand(line) {
    const up = line.toUpperCase();
    if (authStep === 1) {
      authStep = 2;
      return reply("334 UGFzc3dvcmQ6"); // "Password:"
    }
    if (authStep === 2) {
      authStep = 0;
      return reply("235 2.7.0 Authentication successful");
    }
    if (up.startsWith("EHLO")) {
      reply("250-clisus-dev-inbox");
      reply("250-8BITMIME");
      return reply("250 AUTH LOGIN PLAIN");
    }
    if (up.startsWith("HELO")) return reply("250 clisus-dev-inbox");
    if (up.startsWith("AUTH LOGIN")) {
      // "AUTH LOGIN" → challenge username; "AUTH LOGIN <b64>" → challenge password
      authStep = up.trim() === "auth login" ? 1 : 2;
      return reply(authStep === 1 ? "334 VXNlcm5hbWU6" : "334 UGFzc3dvcmQ6");
    }
    if (up.startsWith("AUTH")) return reply("235 2.7.0 Authentication successful");
    if (up.startsWith("MAIL FROM") || up.startsWith("RCPT TO")) return reply("250 OK");
    if (up.startsWith("DATA")) {
      mode = "data";
      dataLines = [];
      return reply("354 End data with <CR><LF>.<CR><LF>");
    }
    if (up.startsWith("RSET")) {
      dataLines = [];
      return reply("250 OK");
    }
    if (up.startsWith("NOOP")) return reply("250 OK");
    if (up.startsWith("QUIT")) {
      reply("221 2.0.0 Bye");
      return sock.end();
    }
    return reply("250 OK");
  }

  sock.write("220 clisus-dev-inbox ESMTP (development only)\r\n");
  sock.on("data", (chunk) => {
    buf += chunk;
    for (;;) {
      if (mode === "data") {
        const end = buf.indexOf("\r\n.\r\n");
        if (end === -1) return;
        dataLines.push(buf.slice(0, end));
        buf = buf.slice(end + 5);
        mode = "cmd";
        const message = dataLines.join("");
        dataLines = [];
        try {
          fs.writeFileSync(LATEST, message);
          const subject = (message.match(/^Subject:\s*(.*)$/mi) || [null, "(none)"])[1];
          fs.appendFileSync(
            INDEX,
            `${new Date().toISOString()}  subject="${subject}"  bytes=${message.length}\n`
          );
          console.log(`[dev-inbox] message saved → ${LATEST}`);
        } catch (e) {
          console.error("[dev-inbox] save failed:", e.message);
        }
        reply("250 2.0.0 Ok: queued");
        continue;
      }
      const nl = buf.indexOf("\r\n");
      if (nl === -1) return;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      handleCommand(line);
    }
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[dev-inbox] SMTP catcher on 127.0.0.1:${PORT} — messages → ${LATEST}`);
});
