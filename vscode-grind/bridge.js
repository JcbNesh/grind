/**
 * How the browser reaches VS Code: a small server on this computer only,
 * open just while something is being handed over.
 *
 * The one who may talk to it is the Grind helper (Tampermonkey). Any web page
 * can send requests to 127.0.0.1, so a request must carry a one-time token in a
 * custom header. A page cannot send such a header without asking first (CORS),
 * and that question is never answered yes here.
 */
import { createServer } from "node:http";

/**
 * Where the helper looks for a window that is waiting for problems. Not 27121:
 * that is Competitive Programming Helper's, which says yes to anything.
 */
export const OPEN_PORTS = [41871, 41872, 41873, 41874, 41875];
export const TOKEN = /^[a-f0-9]{32}$/;
const MAX_BODY = 5_000_000;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (d) => {
      size += d.length;
      if (size > MAX_BODY) {
        reject(new Error("Too large."));
        req.destroy();
      } else parts.push(d);
    });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve(server.address().port);
    });
  });
}

/**
 * `answer(path, body)` returns what to send back. With `idle` it closes by itself
 * after that many ms without a request, calling `onIdle`.
 */
export async function openBridge({ token, ports = [0], idle, answer, onIdle }) {
  let timer;
  const server = createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        connection: "close",
      });
      res.end(JSON.stringify(data));
    };
    const { port } = server.address() ?? {};
    // The Host check stops a site whose name was pointed at this computer.
    if (req.headers.host !== `127.0.0.1:${port}` || req.headers["x-grind"] !== token)
      return send(403, { error: "Not for you." });
    if (req.method !== "POST") return send(405, { error: "POST only." });
    touch();
    if (req.url === "/hello") return send(200, { grind: true });
    try {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      send(200, (await answer(req.url, body)) ?? { ok: true });
    } catch (e) {
      if (!res.destroyed)
        send(400, { error: e instanceof Error ? e.message : "Failed." });
    }
  });
  const close = () => {
    clearTimeout(timer);
    server.close();
  };
  function touch() {
    clearTimeout(timer);
    if (!idle) return;
    timer = setTimeout(() => {
      close();
      onIdle?.();
    }, idle);
  }

  let port = 0;
  for (const p of ports) {
    try {
      port = await listen(server, p);
      break;
    } catch (e) {
      if (e.code !== "EADDRINUSE" && e.code !== "EACCES") throw e;
    }
  }
  if (!port)
    throw new Error(
      "Every Grind port on this computer is busy. Try again in a minute.",
    );
  touch();
  return { port, close };
}
