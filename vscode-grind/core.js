/**
 * Everything that does not need VS Code: names, folders, languages, running
 * tests. Kept apart so `npm run test:vscode` can check it with plain Node.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { compile, runOne, which } from "./build.js";

const WINDOWS = process.platform === "win32";

/**
 * One entry per language, by file extension. A new language is one more entry:
 * the programs it needs, how to build it (if it is built) and run it, and what
 * the helper calls it on Codeforces and Eolymp. `id` is the page's name for it.
 */
export const LANGS = {
  ".py": {
    id: "python",
    name: "Python",
    template: "# Read the input with input(), print the answer.\n\n",
    needs: (settings) => ({ python: settings.python || "python" }),
    install: "winget install Python.Python.3.13",
    run: (tools, file) => [tools.python, ["-X", "utf8", file]],
    submitAs: (settings) => (settings.submitAs === "python" ? "python" : "pypy"),
    eolymp: (settings) =>
      settings.submitAs === "python" ? "python:3.13-python" : "python:3.11-pypy",
    // LeetCode's names for it; its Pandas problems take only the second.
    leetcode: ["python3", "pythondata"],
  },
  ".cpp": {
    id: "cpp",
    name: "C++",
    template:
      "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n\n    return 0;\n}\n",
    needs: (settings) => ({ "g++": settings.cpp || "g++" }),
    install: "winget install BrechtSanders.WinLibs.POSIX.UCRT",
    build: (tools) => ({
      source: "main.cpp",
      output: "main.exe",
      command: tools["g++"],
      args: [
        ...["-O2", "-std=c++20", "main.cpp", "-o", "main.exe"],
        // No DLLs to look for, and the deep recursion Codeforces allows.
        ...(WINDOWS ? ["-static", "-Wl,--stack,268435456"] : []),
      ],
    }),
    run: (tools, file, dir) => [path.join(dir, "main.exe"), []],
    submitAs: () => "cpp",
    eolymp: () => "cpp:23-gnu14",
    leetcode: ["cpp"],
  },
  ".kt": {
    id: "kotlin",
    name: "Kotlin",
    template: "fun main() {\n    // val n = readln().toInt()\n\n}\n",
    needs: (settings, env = process.env) => ({
      java: env.JAVA_HOME ? path.join(env.JAVA_HOME, "bin", "java") : "java",
      kotlinc: settings.kotlin || "kotlinc",
    }),
    install:
      "1. winget install EclipseAdoptium.Temurin.21.JDK\n2. Unpack kotlin-compiler-….zip from https://github.com/JetBrains/kotlin/releases/latest\n3. In the VS Code settings, set grind.kotlin to its kotlinc\\bin\\kotlinc.bat",
    build: (tools) => ({
      source: "main.kt",
      output: "main.jar",
      command: tools.kotlinc,
      args: ["main.kt", "-include-runtime", "-d", "main.jar"],
    }),
    run: (tools) => [tools.java, ["-Xss64m", "-jar", "main.jar"]],
    submitAs: () => "kotlin",
    eolymp: () => "kotlin:2.4",
    leetcode: ["kotlin"],
  },
  // On LeetCode only.
  ".js": { id: "javascript", name: "JavaScript", leetcode: ["javascript"] },
  ".ts": { id: "typescript", name: "TypeScript", leetcode: ["typescript"] },
};
export const DEFAULT_EXT = ".py";
export const langOf = (file) => LANGS[path.extname(file).toLowerCase()] ?? null;
/** Holds statements and tests beside the solutions; hidden in the explorer. */
export const META = ".grind";

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A name Windows, macOS and Linux all accept, and that cannot leave its folder. */
export function safeName(name, fallback = "Untitled") {
  let s = String(name ?? "")
    .replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  s = [...s]
    .slice(0, 80)
    .join("")
    .replace(/^\.+|[. ]+$/g, "")
    .trim();
  if (!s) return fallback;
  return RESERVED.test(s.split(".")[0].trim()) ? `${s}_` : s;
}

const ID = /^\d{1,6}[A-Z]\d?$/;
const EOLYMP_ID = /^eo(\d{1,7}|[a-z0-9]{20,40})$/;
const EOLYMP_REF = /^[a-z0-9]{1,40}$/;
const SLUG = /^[a-z0-9-]{1,120}$/;
const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/** What LeetCode calls this file's language in this problem; "" when it does not take it. */
export function leetcodeLang(problem, ext) {
  const names = LANGS[ext]?.leetcode ?? [];
  return names.find((n) => typeof problem.snippets?.[n] === "string") ?? "";
}

/** The languages a problem can be solved in here, by file extension. */
export const extsOf = (problem) =>
  Object.keys(LANGS).filter((e) =>
    problem.site === "lc" ? leetcodeLang(problem, e) : LANGS[e].submitAs,
  );

function readLeetCode(p) {
  if (!SLUG.test(p?.slug ?? "")) return null;
  const known = Object.values(LANGS).flatMap((l) => l.leetcode);
  const problem = {
    id: p.slug,
    site: "lc",
    slug: p.slug,
    number: /^\d{1,6}$/.test(p.number) ? p.number : "",
    questionId: /^\d{1,9}$/.test(p.questionId) ? p.questionId : "",
    name: text(p.name, 200),
    snippets: Object.fromEntries(
      (Array.isArray(p.snippets) ? p.snippets : [])
        .filter((s) => known.includes(s?.lang) && typeof s.code === "string")
        .map((s) => [s.lang, s.code.replace(/\r/g, "").slice(0, 20_000)]),
    ),
    solved: p.solved === true,
    // A round that is on, and until when (epoch seconds): it is submitted into that.
    live:
      SLUG.test(p.live?.contest ?? "") && Number.isFinite(p.live.until)
        ? { contest: p.live.contest, until: p.live.until }
        : null,
  };
  return extsOf(problem).length ? problem : null;
}

/**
 * An Eolymp problem is a whole program, as on Codeforces. `id` is what its API calls
 * it, `number` what its pages do; the two can differ.
 */
function readEolymp(p) {
  if (!EOLYMP_ID.test(p.id ?? "") || !/^(\d{1,7}|[A-Z]{1,2})$/.test(p.number ?? ""))
    return null;
  return {
    id: p.id,
    site: "eo",
    number: p.number,
    name: text(p.name, 200),
    solved: p.solved === true,
    // A contest that is on, until when (epoch seconds), and the problem's name in it.
    live:
      EOLYMP_REF.test(p.live?.contest ?? "") &&
      EOLYMP_REF.test(p.live.ref ?? "") &&
      Number.isFinite(p.live.until)
        ? { contest: p.live.contest, ref: p.live.ref, until: p.live.until }
        : null,
  };
}

/** What a new file starts with; on LeetCode its own starter code. */
export function starterOf(problem, ext) {
  if (problem.site !== "lc") return LANGS[ext].template;
  const code = problem.snippets[leetcodeLang(problem, ext)] ?? "";
  // LeetCode has these names ready; an editor marks them as unknown.
  const typed = ext === ".py" && /\b(List|Optional|Dict|Set|Tuple)\[/.test(code);
  return `${typed ? "from typing import *\n\n" : ""}${code.replace(/\n+$/, "")}\n`;
}

/** The page's list of problems, checked. Throws when it makes no sense. */
export function readSet(body) {
  const problems = [];
  for (const p of Array.isArray(body?.problems) ? body.problems.slice(0, 60) : []) {
    if (p?.site === "lc" || p?.site === "eo") {
      const read = p.site === "lc" ? readLeetCode(p) : readEolymp(p);
      if (read && !problems.some((x) => x.id === read.id)) problems.push(read);
      continue;
    }
    const id = `${p?.contestId}${p?.index}`;
    if (ID.test(id) && !problems.some((x) => x.id === id))
      problems.push({
        id,
        contestId: Number(p.contestId),
        index: p.index,
        name: text(p.name, 200),
        solved: p.solved === true,
      });
  }
  if (!problems.length) throw new Error("No problems came from the page.");
  return {
    title: safeName(text(body.title, 200), "Codeforces"),
    problems,
    ext: Object.keys(LANGS).find((e) => LANGS[e].id === body.lang) ?? DEFAULT_EXT,
    // Problems opened one by one share a folder but are not a set.
    single: body.single === true,
    // When the round or race is over, in ms; 0 when it has no clock.
    ends: Number.isFinite(body.ends) ? body.ends : 0,
    current: problems.some((p) => p.id === body.current)
      ? body.current
      : problems[0].id,
  };
}

/** One statement from the page, checked. */
export function readStatement(s) {
  const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
  return {
    timeLimit: text(s?.timeLimit, 60),
    memoryLimit: text(s?.memoryLimit, 60),
    difficulty: text(s?.difficulty, 20),
    /** What the tests here cannot tell, e.g. for an interactive problem. */
    note: text(s?.note, 300),
    // LeetCode: inputs only, one line per parameter. Its judge knows the answers.
    examples: list(s?.examples, 30).map((x) => text(x, 200_000)),
    params: list(s?.params, 30).map((x) => text(x, 60)),
    sections: list(s?.sections, 30).map((x) => ({
      title: text(x?.title, 100),
      html: text(x?.html, 400_000),
      after: x?.after === true,
    })),
    samples: list(s?.samples, 30).map((x) => ({
      input: text(x?.input, 200_000),
      output: text(x?.output, 200_000),
      cases: list(x?.cases, 5000).map((n) => Number(n) || 0),
    })),
    files: text(s?.files, 120),
  };
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/** Written beside and then renamed, so a crash never leaves half a file. */
async function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 1));
  await rename(tmp, file);
}

const stemOf = (file) => path.basename(file, path.extname(file));
const setFile = (dir) => path.join(dir, META, "set.json");
const problemFile = (dir, id) => path.join(dir, META, `${id}.json`);

/** A new file from your template or ours. "wx" leaves an existing one alone. */
async function makeFile(dir, problem) {
  const { file } = problem;
  const ext = path.extname(file);
  const ours = starterOf(problem, ext);
  const template =
    problem.site === "lc"
      ? ours
      : await readFile(path.join(path.dirname(dir), `template${ext}`), "utf8").catch(
          () => ours,
        );
  await writeFile(path.join(dir, file), template, { flag: "wx" }).catch((e) => {
    if (e.code !== "EEXIST") throw e;
  });
}

/**
 * Makes the folder and one file per problem. A file that is already there is
 * never written to: it may hold a solution. Problems from an earlier open of
 * the same folder stay in its list, and one opened in a second language gets a
 * second file beside the first.
 */
export async function createSet(root, set) {
  const { ext, single } = set;
  const dir = path.join(root, set.title);
  await mkdir(path.join(dir, META), { recursive: true });
  const known = (await readJson(setFile(dir)))?.problems ?? [];
  const oneRound =
    !single &&
    [...known, ...set.problems].every(
      (p) => p.contestId && p.contestId === set.problems[0].contestId,
    );
  const problems = [...known];
  for (const p of set.problems) {
    let entry = problems.find((x) => x.id === p.id);
    if (!entry) {
      const number = p.site ? p.number : oneRound ? p.index : p.id;
      const file = `${safeName(`${number} - ${p.name}`)}${ext}`;
      problems.push((entry = { ...p, file }));
    }
    // Not every problem takes the language you chose.
    const offered = extsOf(p);
    Object.assign(entry, p, {
      solved: Boolean(entry.solved || p.solved),
      file: stemOf(entry.file) + (offered.includes(ext) ? ext : offered[0]),
    });
    await makeFile(dir, entry);
  }
  await writeJson(setFile(dir), { title: set.title, single, ends: set.ends, problems });
  return {
    dir,
    file: path.join(dir, problems.find((p) => p.id === set.current).file),
    set,
  };
}

/** Keeps the tests you added when a statement arrives again. */
export async function saveStatement(dir, id, statement) {
  const old = await readJson(problemFile(dir, id));
  await writeJson(problemFile(dir, id), { ...statement, mine: old?.mine ?? [] });
}

export async function saveMyTests(dir, id, mine) {
  const old = (await readJson(problemFile(dir, id))) ?? readStatement(null);
  await writeJson(problemFile(dir, id), { ...old, mine });
}

/** The problem a file belongs to, or null for any other file. */
export async function findProblem(file) {
  const dir = path.dirname(file);
  const set = await readJson(setFile(dir));
  if (!Array.isArray(set?.problems)) return null;
  if (!langOf(file)) return null;
  const name = stemOf(file).toLowerCase();
  const problem = set.problems.find(
    (p) => stemOf(String(p.file)).toLowerCase() === name,
  );
  if (!problem) return null;
  const data = await readJson(problemFile(dir, problem.id));
  return {
    dir,
    file: path.join(dir, stemOf(problem.file) + path.extname(file)),
    title: set.title,
    single: set.single === true,
    ends: Number(set.ends) || 0,
    problems: set.problems,
    problem,
    statement: data,
    mine: Array.isArray(data?.mine) ? data.mine : [],
  };
}

/** Remembers an accept, for the ticks beside the problems. */
export async function markSolved(dir, id) {
  const set = await readJson(setFile(dir));
  const problem = set?.problems?.find((p) => p.id === id);
  if (!problem || problem.solved) return;
  problem.solved = true;
  await writeJson(setFile(dir), set);
}

/**
 * The problem's file in another language, made if it is not there yet. The
 * problem's tab leads to it from now on; the old file stays.
 */
export async function switchLanguage(dir, id, ext) {
  const set = await readJson(setFile(dir));
  const problem = set?.problems?.find((p) => p.id === id);
  if (!problem || !extsOf(problem).includes(ext)) throw new Error("Unknown problem.");
  problem.file = stemOf(problem.file) + ext;
  await makeFile(dir, problem);
  await writeJson(setFile(dir), set);
  return path.join(dir, problem.file);
}

/** Same rule as the site: spaces at line ends and blank lines at the end do not count. */
export function sameOutput(actual, expected) {
  const norm = (s) =>
    s
      .replace(/\r/g, "")
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .trimEnd();
  return norm(actual) === norm(expected);
}

/** "2 seconds" → 2000. */
export function limitMs(timeLimit) {
  const n = Number(/[\d.]+/.exec(timeLimit ?? "")?.[0]);
  return n > 0 ? n * 1000 : 2000;
}

const statusOf = (r, expected) => {
  if (r.stop) return r.stop; // "time" or "output"
  if (r.error) return "error";
  if (expected === null) return "ran";
  return sameOutput(r.stdout, expected) ? "ok" : "wrong";
};

/** The programs a language needs, found; or an error that says how to get them. */
function toolsFor(lang, settings) {
  const tools = {};
  const missing = [];
  for (const [name, command] of Object.entries(lang.needs(settings))) {
    tools[name] = which(command);
    if (!tools[name]) missing.push(name);
  }
  if (!missing.length) return tools;
  const how = WINDOWS
    ? `Install, then close and reopen VS Code:\n${lang.install}`
    : "Install, then close and reopen VS Code.";
  throw new Error(
    `${missing.join(" and ")} ${missing.length > 1 ? "were" : "was"} not found on this computer, so ${lang.name} tests cannot run. ${how}`,
  );
}

/**
 * Runs a solution on every test, one after another so the times mean something.
 * Code that does not compile gives one result, not one per test.
 */
export async function runTests(file, tests, settings, { timeLimit, signal, onResult }) {
  const lang = langOf(file);
  if (!lang) throw new Error("Grind cannot run this kind of file.");
  const tools = toolsFor(lang, settings);
  let dir = path.dirname(file);
  if (lang.build) {
    const built = await compile(file, { ...lang.build(tools), signal });
    if (signal?.aborted) return [];
    const { failed } = built;
    if (failed)
      return [
        {
          status: "compile",
          stdout: "",
          stderr: (failed.stderr || failed.stdout).slice(0, 20_000),
          error: failed.error,
          ms: failed.ms,
        },
      ];
    dir = built.dir;
  }
  const [command, args] = lang.run(tools, file, dir);
  // Your computer is not Codeforces: leave room.
  const timeout = Math.max(5000, limitMs(timeLimit) * 3);
  const results = [];
  for (const t of tests) {
    if (signal?.aborted) break;
    const r = await runOne(command, args, t.input, { cwd: dir, timeout, signal });
    if (r.stop === "cancelled") break;
    results.push({
      status: statusOf(r, t.output),
      stdout: r.stdout.slice(0, 50_000),
      stderr: r.stderr,
      error: r.error,
      ms: r.ms,
    });
    onResult?.(results);
  }
  return results;
}

const VERDICTS = {
  OK: "Accepted",
  WRONG_ANSWER: "Wrong answer",
  TIME_LIMIT_EXCEEDED: "Time limit exceeded",
  MEMORY_LIMIT_EXCEEDED: "Memory limit exceeded",
  RUNTIME_ERROR: "Runtime error",
  COMPILATION_ERROR: "Compilation error",
  IDLENESS_LIMIT_EXCEEDED: "Idleness limit exceeded",
  CHALLENGED: "Hacked",
  SKIPPED: "Skipped",
};

/** `test` is the test being judged, or the one that failed. */
export function verdictText(verdict, test, pretests = false) {
  if (verdict === "OK" && pretests)
    return "Pretests passed. The system tests come after the round.";
  if (verdict === "TESTING") return test > 1 ? `Running on test ${test}…` : "In queue…";
  const name = VERDICTS[verdict] ?? String(verdict).replace(/_/g, " ").toLowerCase();
  if (verdict === "OK" || verdict === "COMPILATION_ERROR" || !test) return name;
  return `${name} on test ${test}`;
}

/** Your submission as the public API sees it, once your browser window is gone. */
export async function apiVerdict(handle, sid, get = fetch) {
  const url = `https://codeforces.com/api/user.status?handle=${encodeURIComponent(handle)}&from=1&count=20`;
  const res = await get(url, { signal: AbortSignal.timeout(15_000) });
  const data = await res.json();
  const s = data.status === "OK" ? data.result.find((x) => x.id === sid) : null;
  if (!s) return null;
  const verdict = s.verdict ?? "TESTING";
  return {
    verdict,
    test: verdict === "OK" ? 0 : (s.passedTestCount ?? 0) + 1,
    pretests: s.testset === "PRETESTS",
  };
}

/** Chrome's usual places. */
export function findChrome(configured, env = process.env) {
  const places = [
    configured,
    ...[env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA]
      .filter(Boolean)
      .map((p) => path.join(p, "Google", "Chrome", "Application", "chrome.exe")),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
  ];
  return places.find((p) => p && existsSync(p)) ?? null;
}

/** "1:05:09", "4:07". */
export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
