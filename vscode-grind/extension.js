/**
 * Grind for VS Code. The page (jcbnesh.com/grind) sends problems here through
 * the Grind helper; here they become files, a statement on the left and tests
 * below the code. Submitting goes back through your own browser, so your
 * Codeforces login never comes near this extension.
 */
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import * as vscode from "vscode";

import { OPEN_PORTS, TOKEN, openBridge } from "./bridge.js";
import {
  LANGS,
  META,
  addProblem,
  apiVerdict,
  countdown,
  createSet,
  extsOf,
  findChrome,
  findProblem,
  langOf,
  leetcodeLang,
  loadList,
  markSolved,
  placeIn,
  problemOfList,
  readList,
  readSet,
  readStatement,
  runTests,
  samePath,
  saveList,
  saveMyTests,
  saveStatement,
  searchList,
  starterOf,
  switchLanguage,
  verdictText,
} from "./core.js";
import { leetCode, readEolympVerdict, readRun, readVerdict } from "./leetcode.js";
import { View } from "./views.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER = "2.6.0";
const EOLYMP_HELPER = "2.8.1";
const LOAD_HELPER = "2.10.0";
const isLc = (p) => p.problem.site === "lc";
const isEo = (p) => p.problem.site === "eo";
const settings = () => vscode.workspace.getConfiguration("grind");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const message = (e) => (e instanceof Error ? e.message : String(e));

/** @type {vscode.ExtensionContext} */
let context;
let problemView;
let testsView;

/** The problem on screen: the last problem file you looked at. */
let shown = null;
/** Per problem: test results and how its submission is going. Gone on restart. */
const runs = new Map();
const keyOf = (p) => p.file.toLowerCase();
const runOf = (p) => {
  const key = keyOf(p);
  if (!runs.has(key))
    runs.set(key, { results: null, running: null, error: "", submit: null });
  return runs.get(key);
};

/* ---------- what is on screen ---------- */

const FONT = { min: 10, max: 32, usual: 15 };
/** The statement and the tests each have a size of their own. */
const fontSize = (name) =>
  Math.min(
    FONT.max,
    Math.max(
      FONT.min,
      // Right after an update VS Code may not know the newer setting yet.
      Number(settings().get(name) ?? settings().get("fontSize")) || FONT.usual,
    ),
  );
const changeFont = (name, by) =>
  settings().update(
    name,
    Math.min(FONT.max, Math.max(FONT.min, fontSize(name) + (by > 0 ? 1 : -1))),
    vscode.ConfigurationTarget.Global,
  );
/** Before 0.11 both had one size: whoever changed it keeps the tests as they were. */
async function splitFont() {
  const size = settings().inspect("fontSize")?.globalValue;
  if (
    size !== undefined &&
    settings().inspect("testsFontSize")?.globalValue === undefined
  )
    // Not known before the window is loaded again; then this runs once more.
    await settings()
      .update("testsFontSize", size, vscode.ConfigurationTarget.Global)
      .then(undefined, () => {});
}

const testsOf = (p) => [
  ...(p.statement?.samples ?? []).map((s, i) => ({ ...s, label: `Sample ${i + 1}` })),
  ...(p.statement?.examples ?? []).map((input, i) => ({
    input,
    output: null,
    label: `Example ${i + 1}`,
  })),
  ...p.mine.map((s, i) => ({ ...s, label: `My test ${i + 1}`, mine: i })),
];

function draw() {
  if (!shown) return;
  const { problem, problems, single, statement, title, ends } = shown;
  problemView.post({
    title,
    problem,
    problems: single ? [problem] : problems,
    statement,
    ends,
    nav: shown.list ? placeIn(shown.list, problem.id) : null,
    load: loads.get(keyOf(shown)) ?? null,
    fontSize: fontSize("fontSize"),
  });
  drawTests();
}

function drawTests() {
  if (!shown) return;
  const run = runOf(shown);
  const lang = langOf(shown.file);
  const { problem } = shown;
  testsView.post({
    id: keyOf(shown),
    name: `${problem.number ?? (shown.list ? problem.id : problem.index)}. ${problem.name}`,
    site: problem.site ?? "cf",
    params: shown.statement?.params ?? [],
    note: shown.statement?.note ?? "",
    loaded: Boolean(shown.statement),
    tests: testsOf(shown),
    results: run.results,
    running: Boolean(run.running),
    error: run.error,
    submit: run.submit,
    lang: { name: lang.name, built: Boolean(lang.build) },
    // One list for both: Python has two compilers on Codeforces.
    choice: isLc(shown)
      ? lang.id
      : (lang.submitAs?.({ submitAs: settings().get("submitAs") }) ?? ""),
    choices: extsOf(problem).flatMap((e) =>
      e === ".py" && !isLc(shown)
        ? [
            ["pypy", "PyPy 3"],
            ["python", "Python 3"],
          ]
        : [[LANGS[e].id, LANGS[e].name]],
    ),
    load: loads.get(keyOf(shown)) ?? null,
    fontSize: fontSize("testsFontSize"),
  });
}

/** Draws only when `p` is still the problem on screen. */
const redraw = (p) => {
  if (shown && keyOf(shown) === keyOf(p)) drawTests();
};

async function follow(editor) {
  // No editor means the focus went to a panel: keep what is shown.
  if (!editor) return;
  const { uri } = editor.document;
  const found = uri.scheme === "file" ? await findProblem(uri.fsPath) : null;
  if (found) await addList(found);
  // Another file was opened meanwhile; that one is followed on its own. A panel
  // that took the focus is no reason to leave this one out.
  const now = vscode.window.activeTextEditor;
  if (now && now.document.uri.toString() !== uri.toString()) return;
  vscode.commands.executeCommand("setContext", "grind.isProblem", Boolean(found));
  if (!found) return;
  shown = found;
  // From now on a Grind tab can find this window.
  leetcode.listen().catch(() => {});
  vscode.commands.executeCommand("setContext", "grind.hasProblem", true);
  vscode.commands.executeCommand("setContext", "grind.hasList", Boolean(found.list));
  watch(found.dir);
  draw();
  loadMissing(found);
}

/** Problems opened one by one can be walked through; a contest or room has its tabs. */
async function addList(p) {
  p.list = p.single ? await loadList(p.dir, p.problem.site) : null;
}

/** Reads the problem on screen from the disk again. */
async function reload() {
  const p = shown;
  if (!p) return;
  const found = await findProblem(p.file);
  if (found) await addList(found);
  // You may have gone to another problem while it was read.
  if (!found || keyOf(shown) !== keyOf(p)) return;
  shown = found;
  draw();
}

/**
 * Another VS Code window may be the one that gets the problems from the page, so
 * what counts is what is on the disk.
 */
let watched = { dir: "", watcher: null };
let saving = 0;
function watch(dir) {
  if (watched.watcher && samePath(watched.dir, dir)) return;
  watched.watcher?.dispose();
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(path.join(dir, META)), "*.json"),
  );
  let soon;
  const again = () => {
    clearTimeout(soon);
    soon = setTimeout(() => saving || reload().catch(() => {}), 150);
  };
  watcher.onDidChange(again);
  watcher.onDidCreate(again);
  watched = { dir, watcher };
}

/* ---------- asking an open Grind tab for a problem ---------- */

/** Per problem: being loaded, or why it did not come. `id` is one that has no file yet. */
const loads = new Map();
const triedAlone = new Set();
/** Problems are on their way from the page. */
let receiving = 0;

/** The page reads and prepares a statement; only it can, in your browser. */
async function fromPage(site, id, live) {
  try {
    return await leetcode.ask({ type: "load", site, problem: id, live });
  } catch (e) {
    if (message(e) !== "Unknown work.") throw e;
    throw new Error(
      `This needs Grind helper ${LOAD_HELPER} or newer. Update it, then reload every open Grind tab.`,
    );
  }
}

/** Gets the statement and tests of a problem again. */
async function load(p) {
  const at = keyOf(p);
  if (loads.get(at)?.busy) return;
  const show = () => shown && keyOf(shown) === at && draw();
  loads.set(at, { busy: true, text: "Loading the problem from your Grind tab…" });
  show();
  try {
    const { problem } = p;
    const live = liveRound(p) ? problem.live : undefined;
    const { statement } = await fromPage(problem.site ?? "cf", problem.id, live);
    await saveStatement(p.dir, problem.id, readStatement(statement));
    loads.delete(at);
  } catch (e) {
    loads.set(at, { busy: false, text: message(e) });
  }
  if (shown && keyOf(shown) === at) await reload();
}

/** Once by itself, when a problem is opened that has nothing in it. */
function loadMissing(p) {
  if (p.statement || receiving || triedAlone.has(keyOf(p))) return;
  triedAlone.add(keyOf(p));
  void load(p);
}

/** The button: the problem on screen again, or the one that could not be opened. */
async function loadAgain() {
  if (!shown) return;
  const { id } = loads.get(keyOf(shown)) ?? {};
  return id ? pick(id) : load(shown);
}

/** No Grind tab is open: opens one, and asks it. */
async function openGrind() {
  if (!shown) return;
  const { id = shown.problem.id } = loads.get(keyOf(shown)) ?? {};
  const url = `https://jcbnesh.com/grind/solve?site=${shown.problem.site ?? "cf"}&p=${id}`;
  const chrome = findChrome(settings().get("browser"));
  if (chrome) spawn(chrome, [url], { detached: true, stdio: "ignore" }).unref();
  else await vscode.env.openExternal(vscode.Uri.parse(url, true));
  await loadAgain();
}

/**
 * The language of new files: the one you chose last, on the page or here. Not that of
 * the file on screen, for some LeetCode problems take nothing but JavaScript.
 */
const languageKey = (site) => (site === "lc" ? "language-lc" : "language");
const languageFor = (p) =>
  context.globalState.get(languageKey(p.problem.site)) ??
  path.extname(p.file).toLowerCase();

/** Opens a problem of the practice list. Its file is made now, not before. */
let picking = false;
async function pick(id) {
  const from = shown;
  if (!from?.list || !id || picking) return;
  picking = true;
  const at = keyOf(from);
  try {
    const known = from.problems.find((p) => p.id === id);
    let file = known && path.join(from.dir, known.file);
    if (!file || !existsSync(file)) {
      let problem = problemOfList(from.list, id);
      let statement = null;
      if (!problem) {
        // LeetCode's starter code is the file, so its page comes first.
        loads.set(at, { busy: true, text: "Loading the next problem…", id });
        draw();
        ({ problem, statement } = await fromPage(from.list.site, id));
      }
      const made = await addProblem(from.dir, problem, languageFor(from));
      if (statement) await saveStatement(from.dir, id, readStatement(statement));
      file = made.file;
    }
    loads.delete(at);
    // As a preview: going past problems does not leave a row of tabs behind.
    await vscode.window.showTextDocument(vscode.Uri.file(file), {
      preview: true,
      viewColumn: vscode.ViewColumn.One,
    });
    await follow(vscode.window.activeTextEditor);
  } catch (e) {
    loads.set(at, { busy: false, text: message(e), id });
    if (shown) draw();
  } finally {
    picking = false;
  }
}
const step = (way) => () =>
  shown?.list ? pick(placeIn(shown.list, shown.problem.id)[way]) : undefined;

function search(query) {
  if (!shown?.list) return;
  const solved = new Set(shown.problems.filter((p) => p.solved).map((p) => p.id));
  problemView.send({
    type: "found",
    query,
    rows: searchList(shown.list, query, { from: shown.problem.id, solved }),
  });
}

async function openProblem(file) {
  // The two panels first, the code last, so the cursor ends up in the code.
  await vscode.commands.executeCommand("grind.tests.focus");
  await vscode.commands.executeCommand("grind.problem.focus");
  await vscode.window.showTextDocument(vscode.Uri.file(file), {
    preview: false,
    viewColumn: vscode.ViewColumn.One,
  });
  // It may have been open already, and then nothing tells that it is on screen.
  await follow(vscode.window.activeTextEditor);
}

/* ---------- problems arriving from the page ---------- */

async function chooseFolder() {
  const suggested = path.join(os.homedir(), "Documents", "Grind");
  const here = `Use ${suggested}`;
  const pick = await vscode.window.showInformationMessage(
    "Where should Grind keep your problem files?",
    {
      modal: true,
      detail: "Each contest, room or practice set gets a folder in there.",
    },
    here,
    "Choose a folder…",
  );
  let folder;
  if (pick === here) folder = suggested;
  else if (pick)
    folder = (
      await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        openLabel: "Use this folder",
      })
    )?.[0]?.fsPath;
  if (!folder) return "";
  await settings().update("folder", folder, vscode.ConfigurationTarget.Global);
  return folder;
}

/** This window shows exactly that folder, not one around it. */
const isOpen = (dir) =>
  Boolean(vscode.workspace.workspaceFolders?.some((f) => samePath(f.uri.fsPath, dir)));

const pendingFile = () => path.join(context.globalStorageUri.fsPath, "pending.json");

/** A window that was just opened, or brought to the front, shows what was asked for. */
async function takePending() {
  let job;
  try {
    job = JSON.parse(await readFile(pendingFile(), "utf8"));
  } catch {
    return;
  }
  if (!isOpen(path.dirname(job.file))) return;
  await rm(pendingFile(), { force: true });
  if (Date.now() - job.at < 120_000) await openProblem(job.file);
}

/** Opens the set's own folder, not the one that holds all of them. */
async function showFolder(dir, file) {
  await mkdir(context.globalStorageUri.fsPath, { recursive: true });
  await writeFile(pendingFile(), JSON.stringify({ file, at: Date.now() }));
  // An empty window or one with another Grind folder is used again; one with a
  // project in it, or with a submission on its way, is left alone.
  const folders = vscode.workspace.workspaceFolders ?? [];
  const busy =
    folders.some((f) => !existsSync(path.join(f.uri.fsPath, META, "set.json"))) ||
    [...runs.values()].some((r) => r.submit?.busy);
  await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(dir), {
    forceNewWindow: busy,
    forceReuseWindow: !busy,
  });
}

/** vscode://jcbnesh.grind-codeforces-leetcode/open?token=…: the page is about to send problems. */
async function receive(token) {
  const root = settings().get("folder") || (await chooseFolder());
  if (!root) return;
  receiving += 1;
  try {
    await takeProblems(root, token);
  } finally {
    receiving -= 1;
  }
  // One that did not come with the others is asked for once more.
  if (shown) loadMissing(shown);
}

function takeProblems(root, token) {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Grind",
      cancellable: true,
    },
    (progress, cancel) =>
      new Promise((resolve, reject) => {
        let made = null;
        let total = 0;
        let got = 0;
        let bridge;
        /** The contest the page waits for, and the clock that shows it. */
        let coming = null;
        let clock;
        const finish = (fn, value) => {
          clearInterval(clock);
          bridge?.close();
          fn(value);
        };
        cancel.onCancellationRequested(() => finish(resolve));
        progress.report({ message: "waiting for the page…" });
        const answer = async (url, body) => {
          // You pressed VS Code before the start. The page says so again and again,
          // and sends the problems the moment they are out.
          if (url === "/wait") {
            if (body.stop) {
              setTimeout(() => finish(resolve), 150);
              return { ok: true };
            }
            coming = { title: String(body.title).slice(0, 120), at: Number(body.at) };
            const tell = () => {
              const left = coming.at - Date.now();
              progress.report({
                message:
                  left > 0
                    ? `${coming.title} starts in ${countdown(left)}. Keep its page open in Chrome.`
                    : `${coming.title}: waiting for the problems…`,
              });
            };
            clock ??= setInterval(tell, 1000);
            tell();
            return { ok: true };
          }
          clearInterval(clock);
          if (url === "/open") {
            try {
              made = await createSet(root, readSet(body));
              const list = made.set.single ? readList(body.list) : null;
              if (list) await saveList(made.dir, list);
              await context.globalState.update(
                languageKey(made.set.problems[0].site),
                made.set.ext,
              );
            } catch (e) {
              // After the reply. Nothing more will come, so do not go on waiting.
              setTimeout(() => finish(reject, e), 150);
              throw e;
            }
            const { set } = made;
            total = set.problems.length;
            progress.report({ message: `${set.title}: reading problems…` });
            if (isOpen(made.dir)) await openProblem(made.file);
            else made.elsewhere = true;
            made.ids = set.problems.map((p) => p.id);
            return { ok: true, key };
          }
          if (!made) throw new Error("The list of problems comes first.");
          if (url === "/problem") {
            if (!made.ids.includes(body.id)) throw new Error("Unknown problem.");
            await saveStatement(made.dir, body.id, readStatement(body.statement));
            got += 1;
            progress.report({
              message: `${got} of ${total} problems ready`,
              increment: 100 / total,
            });
            if (shown?.problem.id === body.id && samePath(shown.dir, made.dir))
              await reload();
            return { ok: true };
          }
          if (url === "/done") {
            // After the reply: opening a folder can restart this window.
            setTimeout(async () => {
              if (made.elsewhere) await showFolder(made.dir, made.file).catch(() => {});
              finish(resolve);
            }, 150);
            return { ok: true };
          }
          throw new Error("Unknown request.");
        };
        openBridge({
          token,
          ports: OPEN_PORTS,
          idle: 100_000,
          answer,
          onIdle: () =>
            finish(
              reject,
              new Error(
                coming
                  ? `The page of ${coming.title} stopped answering. Press VS Code there again.`
                  : `Nothing came from the browser. Check that the Grind helper there is ${HELPER} or newer.`,
              ),
            ),
        }).then((b) => (bridge = b), reject);
      }),
  );
}

/* ---------- tests ---------- */

async function savedDocument(p) {
  const doc = vscode.workspace.textDocuments.find(
    (d) => d.uri.scheme === "file" && d.uri.fsPath.toLowerCase() === keyOf(p),
  );
  if (doc?.isDirty && !(await doc.save()))
    throw new Error("The file could not be saved.");
}

/* ---------- LeetCode ---------- */

/** Made in `activate`, with the key the browser gets when it opens problems. */
let leetcode;
let key;

/** The round this problem is in, while it is on. */
const liveRound = ({ problem: { live } }) =>
  live && Date.now() < live.until * 1000 ? live.contest : undefined;

const lcJob = (p, code) => ({
  slug: p.problem.slug,
  contest: liveRound(p),
  questionId: p.problem.questionId,
  lang: leetcodeLang(p.problem, path.extname(p.file).toLowerCase()),
  code,
});

/** All tests in one go, as LeetCode's own Run button does. */
async function runOnLeetCode(p) {
  const tests = testsOf(p);
  const { params = [] } = p.statement ?? {};
  const inputs = tests.map((t) => t.input.replace(/\r/g, "").trimEnd());
  const odd = inputs.findIndex(
    (s) => params.length && s.split("\n").length !== params.length,
  );
  if (odd >= 0)
    throw new Error(
      `${tests[odd].label} needs ${params.length} ${params.length === 1 ? "line" : "lines"}: ${params.join(", ")}.`,
    );
  const code = await readFile(p.file, "utf8");
  const r = await leetcode.ask({
    type: "lcRun",
    ...lcJob(p, code),
    input: inputs.join("\n"),
  });
  return readRun(r, tests.length);
}

async function submitToLeetCode(p, code, say) {
  const round = liveRound(p);
  say("info", "LeetCode is judging…", true);
  try {
    const v = readVerdict(await leetcode.ask({ type: "lcSubmit", ...lcJob(p, code) }));
    say(v.tone, v.text, false, v);
    if (v.tone === "ok") await accepted(p);
  } catch (e) {
    if (!round) throw e;
    // The clock is running: have LeetCode's own page ready, with the code at hand.
    await vscode.env.clipboard.writeText(code);
    const url = `https://leetcode.com/contest/${round}/problems/${p.problem.slug}/`;
    await vscode.env.openExternal(vscode.Uri.parse(url, true));
    say("bad", `${message(e)} Your code is copied: paste it on LeetCode's page.`);
  }
}

/** Through a Grind tab, like LeetCode: Eolymp takes submissions without a page. */
async function submitToEolymp(p, code, say) {
  say("info", "Eolymp is judging…", true);
  const r = await leetcode
    .ask({
      type: "eoSubmit",
      problem: p.problem.id.slice(2),
      ...(liveRound(p) && { contest: liveRound(p), ref: p.problem.live.ref }),
      lang: langOf(p.file).eolymp({ submitAs: settings().get("submitAs") }),
      code,
    })
    .catch((e) => {
      if (message(e) !== "Unknown work.") throw e;
      throw new Error(
        `Eolymp needs Grind helper ${EOLYMP_HELPER} or newer. Update it, then reload the Grind tab.`,
      );
    });
  const v = readEolympVerdict(r);
  say(v.tone, v.text);
  if (v.tone === "ok") await accepted(p);
}

/** Ticks the problem, on whatever is on screen. */
async function accepted(p) {
  await markSolved(p.dir, p.problem.id);
  await reload();
}

async function run() {
  const p = shown;
  if (!p) return;
  const state = runOf(p);
  // LeetCode's runner cannot be stopped from here.
  if (state.running) return isLc(p) ? undefined : state.running.abort();
  await vscode.commands.executeCommand("grind.tests.focus", { preserveFocus: true });
  state.running = new AbortController();
  state.results = [];
  state.error = "";
  if (!state.submit?.busy) state.submit = null;
  try {
    await savedDocument(p);
    redraw(p);
    if (isLc(p)) {
      state.results = await runOnLeetCode(p);
      return;
    }
    state.results = await runTests(
      p.file,
      testsOf(p),
      {
        python: settings().get("python"),
        cpp: settings().get("cpp"),
        kotlin: settings().get("kotlin"),
      },
      {
        timeLimit: p.statement?.timeLimit,
        signal: state.running.signal,
        onResult: (r) => {
          state.results = [...r];
          redraw(p);
        },
      },
    );
  } catch (e) {
    state.error = message(e);
  } finally {
    state.running = null;
    redraw(p);
  }
}

/** The list in the tests panel: PyPy, Python, C++ or Kotlin for this problem. */
async function chooseLanguage(value) {
  if (!shown) return;
  if (!isLc(shown) && (value === "pypy" || value === "python"))
    await settings().update("submitAs", value, vscode.ConfigurationTarget.Global);
  const id = value === "pypy" ? "python" : value;
  const ext = Object.keys(LANGS).find((e) => LANGS[e].id === id);
  if (!ext) return;
  await context.globalState.update(languageKey(shown.problem.site), ext);
  if (path.extname(shown.file).toLowerCase() === ext) return;
  const file = await switchLanguage(shown.dir, shown.problem.id, ext);
  await vscode.window.showTextDocument(vscode.Uri.file(file), {
    preview: false,
    viewColumn: vscode.ViewColumn.One,
  });
}

async function changeMyTests(change) {
  if (!shown) return;
  shown.mine = change(shown.mine);
  Object.assign(runOf(shown), { results: null, error: "" });
  drawTests();
  saving += 1;
  try {
    await saveMyTests(shown.dir, shown.problem.id, shown.mine);
  } finally {
    saving -= 1;
  }
}

/* ---------- submitting ---------- */

const winArgs = (title, action, ...more) => [
  ...["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"],
  ...["-File", path.join(HERE, "win.ps1"), "-Title", title, "-Action", action, ...more],
];

/** Shows or closes the small Codeforces window. Windows only; elsewhere you close it. */
async function moveWindow(title, action) {
  if (process.platform !== "win32") return;
  await promisify(execFile)("powershell.exe", winArgs(title, action), {
    windowsHide: true,
    timeout: 25_000,
  }).catch(() => {});
}

/**
 * Waits for the window and puts it in the corner. Started before
 * Chrome, and resolved once it is watching, or the window would first be seen
 * at full size. `first` is the title Chrome gives the window before its page loads.
 */
function watchForWindow(title, first) {
  if (process.platform !== "win32") return Promise.resolve();
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", winArgs(title, "corner", "-First", first), {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    child.stdout.once("data", resolve);
    child.on("error", resolve).on("close", resolve);
    setTimeout(resolve, 4000); // a slow start must not hold up the submission
  });
}

function openWindow(url) {
  const chrome = findChrome(settings().get("browser"));
  if (!chrome) return vscode.env.openExternal(vscode.Uri.parse(url, true));
  spawn(chrome, [`--app=${url}`], { detached: true, stdio: "ignore" })
    .on("error", () => vscode.env.openExternal(vscode.Uri.parse(url, true)))
    .unref();
}

/** Asks the public API until the verdict is final, for when judging takes long. */
async function waitForVerdict(handle, sid, tell) {
  for (const end = Date.now() + 10 * 60_000; Date.now() < end;) {
    await sleep(5000);
    const v = await apiVerdict(handle, sid).catch(() => null);
    if (!v) continue;
    tell(v);
    if (v.verdict !== "TESTING") return;
  }
  tell(null);
}

async function submit() {
  const p = shown;
  if (!p) return;
  const state = runOf(p);
  if (state.submit?.busy) return;
  state.error = "";
  const say = (tone, text, busy = false, { detail = "", failed = null } = {}) => {
    state.submit = { tone, text, busy, detail, failed };
    redraw(p);
  };
  const verdict = ({ verdict: v, test, pretests }) => {
    say(
      v === "TESTING" ? "info" : v === "OK" ? "ok" : "bad",
      verdictText(v, test, pretests),
      v === "TESTING",
    );
    if (v === "OK") accepted(p).catch(() => {});
  };

  await vscode.commands.executeCommand("grind.tests.focus", { preserveFocus: true });
  let code;
  try {
    await savedDocument(p);
    code = await readFile(p.file, "utf8");
  } catch (e) {
    return say("bad", message(e));
  }
  const lang = langOf(p.file);
  const starter = starterOf(p.problem, path.extname(p.file).toLowerCase());
  if (!code.trim() || code.replace(/\r/g, "") === starter)
    return say("bad", "There is no code to submit yet.");
  if (isLc(p) || isEo(p))
    return (isLc(p) ? submitToLeetCode : submitToEolymp)(p, code, say).catch((e) =>
      say("bad", message(e)),
    );

  const token = randomBytes(16).toString("hex");
  const title = `Grind submit ${token.slice(0, 8)}`;
  let bridge;
  let asked = false;
  const end = (action) => {
    clearTimeout(silent);
    bridge?.close();
    if (action) moveWindow(title, action);
  };
  // No helper, an old one, or a browser without it: nothing ever asks for the code.
  const silent = setTimeout(() => {
    if (asked) return;
    end();
    say(
      "bad",
      `The browser did not answer. Grind helper ${HELPER} or newer is needed there.`,
    );
  }, 40_000);

  say("info", "Opening Codeforces…", true);
  const { contestId } = p.problem;
  const watching = watchForWindow(title, `codeforces.com_/contest/${contestId}/submit`);
  try {
    bridge = await openBridge({
      token,
      idle: 200_000,
      onIdle: () => say("bad", "Codeforces did not confirm in time. Check its window."),
      answer: async (url, body) => {
        if (url === "/job") {
          asked = true;
          say("info", "Codeforces is checking your browser…", true);
          return {
            contestId: p.problem.contestId,
            index: p.problem.index,
            code,
            lang: lang.submitAs({ submitAs: settings().get("submitAs") }),
            title,
          };
        }
        if (url !== "/status") throw new Error("Unknown request.");
        if (body.stage === "error") {
          say("bad", String(body.error).slice(0, 500));
          setTimeout(() => end(body.keep ? "show" : "close"), 50);
        } else if (body.stage === "sent") {
          say(
            "info",
            `Submitted as ${String(body.language).slice(0, 60)}. In queue…`,
            true,
          );
        } else if (body.stage === "verdict") {
          verdict(body);
          if (body.verdict !== "TESTING") setTimeout(() => end("close"), 50);
        } else if (body.stage === "leave") {
          // Judging is slow: let the window go and ask the public API instead.
          setTimeout(() => end("close"), 50);
          if (body.sid && /^[\w.-]{1,30}$/.test(body.handle ?? ""))
            waitForVerdict(body.handle, body.sid, (v) =>
              v
                ? verdict(v)
                : say("info", "Still judging. See Codeforces for the verdict."),
            );
          else say("info", "Submitted. See Codeforces for the verdict.");
        }
        return { ok: true };
      },
    });
  } catch (e) {
    end();
    return say("bad", message(e));
  }
  await watching;
  openWindow(
    `https://codeforces.com/contest/${contestId}/submit#grind-vscode=${bridge.port}.${token}`,
  );
}

/* ---------- start ---------- */

export function activate(ctx) {
  context = ctx;
  key = ctx.globalState.get("key");
  if (!TOKEN.test(key ?? "")) {
    key = randomBytes(16).toString("hex");
    ctx.globalState.update("key", key);
  }
  leetcode = leetCode({
    key,
    openWindow: (id, type) => {
      const title = `Grind submit ${id}`;
      const site = type === "eoSubmit" ? "eolymp.com" : "leetcode.com";
      watchForWindow(title, `${site}_/robots.txt`).then(() =>
        openWindow(`https://${site}/robots.txt#grind-submit=${id}`),
      );
      // It closes by itself; this is for one that could not.
      return () => setTimeout(() => moveWindow(title, "close"), 1500);
    },
  });
  const guard =
    (fn) =>
    (...args) =>
      Promise.resolve(fn(...args)).catch((e) =>
        vscode.window.showErrorMessage(`Grind: ${message(e)}`),
      );

  problemView = new View(
    ctx,
    "problem",
    guard(async (m) => {
      if (m.font) return changeFont("fontSize", m.font);
      if (m.type === "search") return search(String(m.query).slice(0, 100));
      if (m.type === "step") return step(m.way === "next" ? "next" : "previous")();
      if (m.type === "pick") return pick(String(m.id));
      if (m.type === "reload") return loadAgain();
      if (m.type === "grind") return openGrind();
      const p = shown?.problems.find((x) => x.id === m.open);
      if (p)
        await vscode.window.showTextDocument(
          vscode.Uri.file(path.join(shown.dir, p.file)),
          {
            preview: false,
          },
        );
      if (m.link && shown) {
        const { contestId, index, slug, number } = shown.problem;
        await vscode.env.openExternal(
          vscode.Uri.parse(
            isLc(shown)
              ? `https://leetcode.com/problems/${slug}/`
              : isEo(shown)
                ? `https://eolymp.com/problems/${number}`
                : `https://codeforces.com/contest/${contestId}/problem/${index}`,
          ),
        );
      }
    }),
  );
  testsView = new View(
    ctx,
    "tests",
    guard(async (m) => {
      if (m.type === "run") return run();
      if (m.type === "submit") return submit();
      if (m.type === "font") return changeFont("testsFontSize", m.by);
      if (m.type === "reload") return loadAgain();
      if (m.type === "lang") return chooseLanguage(m.value);
      if (m.type === "add")
        return changeMyTests((t) => [
          ...t,
          {
            input: String(m.input),
            output: String(m.output).trim() ? String(m.output) : null,
          },
        ]);
      if (m.type === "remove")
        return changeMyTests((t) => t.filter((_, i) => i !== m.index));
    }),
  );

  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider("grind.problem", problemView),
    vscode.window.registerWebviewViewProvider("grind.tests", testsView),
    vscode.commands.registerCommand("grind.run", guard(run)),
    vscode.commands.registerCommand("grind.submit", guard(submit)),
    vscode.commands.registerCommand("grind.next", guard(step("next"))),
    vscode.commands.registerCommand("grind.previous", guard(step("previous"))),
    vscode.commands.registerCommand("grind.reload", guard(loadAgain)),
    { dispose: () => watched.watcher?.dispose() },
    vscode.commands.registerCommand("grind.chooseFolder", guard(chooseFolder)),
    vscode.window.registerUriHandler({
      handleUri: guard(async (uri) => {
        const token = new URLSearchParams(uri.query).get("token") ?? "";
        if (uri.path === "/open" && TOKEN.test(token)) await receive(token);
      }),
    }),
    vscode.window.onDidChangeActiveTextEditor(guard(follow)),
    vscode.window.onDidChangeWindowState(
      guard((s) => (s.focused ? takePending() : undefined)),
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("grind.submitAs") ||
        e.affectsConfiguration("grind.fontSize") ||
        e.affectsConfiguration("grind.testsFontSize")
      )
        draw();
    }),
  );
  guard(splitFont)();
  guard(follow)(vscode.window.activeTextEditor);
  guard(takePending)();
  // For the tests in scripts/.
  return {
    receive,
    state: () => ({
      shown,
      run: shown && runOf(shown),
      load: shown && loads.get(keyOf(shown)),
    }),
    run,
    submit,
    pick,
    step,
    loadAgain,
  };
}

export function deactivate() {
  leetcode?.close();
}
