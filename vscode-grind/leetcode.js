/**
 * Run and Submit on LeetCode, and Submit on Eolymp. LeetCode's judge calls your
 * function, knows the expected answers and takes every language, so nothing runs on
 * this computer. Eolymp's problems are whole programs, tested here as Codeforces' are.
 *
 * Only your own browser is logged in there. The Grind helper in an open Grind
 * tab asks this extension for work every second, sends it to the site and brings
 * the answer back; no window opens for it. Only a submission without such a tab
 * gets a small window of its own. The browser and VS Code know each other by a
 * key that was handed over when you pressed VS Code on the page.
 *
 * Every question is answered at once. Tampermonkey sends one request at a time,
 * for all tabs together, so one that is kept waiting stops the whole helper.
 */
import { randomBytes } from "node:crypto";

import { openBridge } from "./bridge.js";

/** Where the helper looks for work. One for all VS Code windows. */
export const WORK_PORT = 41881;
const HELPER = "2.11.0";
const NOBODY = `No Grind tab is connected. Open jcbnesh.com/grind in Chrome, or click its tab, and try again (helper ${HELPER} or newer).`;

const siteOf = (work) => (work.type === "eoSubmit" ? "Eolymp" : "LeetCode");

/**
 * `openWindow` shows a window that submits once; it returns how to close it. The
 * times are shorter in the tests.
 */
export function leetCode({
  key,
  port = WORK_PORT,
  pickUp = 5000,
  connect = 16_000,
  judge = 170_000,
  /** A tab asks every second, or every four when it had found nobody. */
  settle = 5000,
  openWindow = null,
}) {
  let opened = 0;
  let asked = 0;
  /** A promise of the open door, or null. */
  let bridge = null;
  /** Work nobody has taken, and everything being waited for. */
  const queue = [];
  const jobs = new Map();

  /** Gives a job to a tab. One that does not confirm it at once is not there any more. */
  function hand(job) {
    job.turn += 1;
    const { turn } = job;
    setTimeout(() => {
      if (jobs.get(job.id) === job && !job.taken && job.turn === turn)
        queue.unshift(job);
    }, pickUp);
    return { ...job.work, id: job.id, turn };
  }

  async function answer(url, body) {
    if (url === "/job") {
      asked = Date.now();
      return queue.length ? hand(queue.shift()) : {};
    }
    // From another VS Code window, which found the port taken by this one.
    if (url === "/ask")
      return here(body).then(
        (data) => ({ data }),
        (e) => ({ failed: e.message }),
      );
    const job = jobs.get(body.id);
    if (url === "/got") {
      // Only the tab that has it now, or a submission could be sent twice.
      if (!job || job.taken || job.turn !== body.turn) throw new Error("Too late.");
      job.taken = true;
      return { ok: true };
    }
    if (url === "/result") {
      if (body.ok) job?.done(body.data ?? {});
      else job?.fail(new Error(String(body.error).slice(0, 500)));
      return { ok: true };
    }
    throw new Error("Unknown request.");
  }

  function here(work) {
    return new Promise((resolve, reject) => {
      const id = randomBytes(8).toString("hex");
      let closeWindow = null;
      const finish = (fn) => (value) => {
        clearTimeout(alone);
        clearTimeout(late);
        clearTimeout(help);
        closeWindow?.();
        jobs.delete(id);
        const at = queue.indexOf(job);
        if (at >= 0) queue.splice(at, 1);
        fn(value);
      };
      const job = { id, work, turn: 0, taken: false };
      job.done = finish(resolve);
      job.fail = finish(reject);
      const spare = /Submit$/.test(work.type) ? openWindow : null;
      const alone = setTimeout(
        () => job.taken || job.fail(new Error(NOBODY)),
        spare ? connect * 2 : connect,
      );
      // A tab that is there has asked by now, or will before the door is old enough.
      const there =
        Date.now() - asked < settle || [...jobs.values()].some((j) => j.taken);
      const patience = there ? settle : settle - (Date.now() - opened);
      const help = setTimeout(
        () => {
          if (spare && !job.taken) closeWindow = spare(id.slice(0, 8), work.type);
        },
        Math.max(0, patience),
      );
      const late = setTimeout(
        () => job.fail(new Error(`${siteOf(work)} did not answer in time. Try again.`)),
        judge,
      );
      jobs.set(id, job);
      queue.push(job);
    });
  }

  /** Opens the door, once. It stays open as long as this window. */
  function listen() {
    bridge ??= openBridge({ token: key, ports: [port], answer }).then(
      (b) => {
        opened = Date.now();
        return b;
      },
      (e) => {
        bridge = null;
        throw e;
      },
    );
    return bridge;
  }

  /** Through the window that has the door; null when it is gone or not Grind. */
  async function elsewhere(work) {
    const post = (path, body) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers: { "x-grind": key },
        body: JSON.stringify(body),
      }).then((r) => (r.ok ? r.json() : null));
    const there = await post("/hello", {}).catch(() => null);
    return there?.grind === true ? post("/ask", work).catch(() => null) : null;
  }

  return {
    listen,
    /** A Grind tab asked this window for work a moment ago. */
    connected: () => Boolean(bridge) && Date.now() - asked < settle,
    async ask(work) {
      for (let tries = 0; tries < 2; tries++) {
        if (
          await listen().then(
            () => true,
            () => false,
          )
        )
          return here(work);
        const r = await elsewhere(work);
        if (r?.failed) throw new Error(r.failed);
        if (r) return r.data;
      }
      throw new Error(`Another program uses port ${port}, which Grind needs.`);
    },
    close() {
      bridge?.then((b) => b.close()).catch(() => {});
      bridge = null;
    },
  };
}

/** One row per test, from what LeetCode's runner sends. Throws with the error it reports. */
export function readRun(r, count) {
  const full =
    r.full_compile_error || r.compile_error || r.full_runtime_error || r.runtime_error;
  if (full || r.run_success === false)
    throw new Error(
      [r.status_msg || "It did not run", full].filter(Boolean).join("\n"),
    );
  const answers = r.code_answer ?? [];
  const expected = r.expected_code_answer ?? [];
  const compare = r.compare_result ?? "";
  return Array.from({ length: count }, (_, i) => {
    const stdout = String(answers[i] ?? "");
    const want = String(expected[i] ?? "");
    const ok = compare ? compare[i] === "1" : stdout === want;
    return {
      status: ok ? "ok" : "wrong",
      stdout,
      expected: want,
      printed: String(r.std_output_list?.[i] ?? ""),
      stderr: "",
      error: "",
      ms: null,
    };
  });
}

const EOLYMP = {
  ACCEPTED: "Accepted",
  WRONG_ANSWER: "Wrong answer",
  TIME_LIMIT_EXCEEDED: "Time limit exceeded",
  CPU_EXHAUSTED: "Time limit exceeded",
  MEMORY_OVERFLOW: "Memory limit exceeded",
  RUNTIME_ERROR: "Runtime error",
};

/** Eolymp's verdict in one line; it does not say which test failed. */
export function readEolympVerdict({ status, verdict, score }) {
  if (verdict === "ACCEPTED") return { tone: "ok", text: "Accepted" };
  if (status === "ERROR") return { tone: "bad", text: "Compilation error" };
  if (status === "FAILURE")
    return { tone: "bad", text: "Eolymp could not judge it. Submit again." };
  if (!verdict)
    return { tone: "info", text: "Still judging. See Eolymp for the verdict." };
  const name = EOLYMP[verdict] ?? String(verdict).replace(/_/g, " ").toLowerCase();
  return { tone: "bad", text: score ? `${name}, ${score}` : name };
}

/** The verdict in one line, and the test that failed or the compiler's words. */
export function readVerdict(r) {
  const ok = r.status_msg === "Accepted";
  const text = [
    r.status_msg || "No verdict",
    r.total_testcases && `${r.total_correct ?? 0} of ${r.total_testcases} tests passed`,
    ok && r.status_runtime && `runtime ${r.status_runtime}`,
    ok && r.status_memory && `memory ${r.status_memory}`,
  ]
    .filter(Boolean)
    .join(", ");
  const detail = ok ? "" : r.full_compile_error || r.full_runtime_error || "";
  const failed =
    !ok && r.last_testcase
      ? {
          input: String(r.last_testcase),
          stdout: String(r.code_output ?? ""),
          expected: String(r.expected_output ?? ""),
        }
      : null;
  return { tone: ok ? "ok" : "bad", text, detail, failed };
}
