/**
 * Everything that does not need VS Code: names, folders, languages, running
 * tests. Kept apart so `npm run test:vscode` can check it with plain Node.
 */
import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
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
const ROOM = /^[2-9A-HJKMNP-Z]{4}$/;
const LANGUAGE = /^[a-z]{2}$/;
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
    // A race: its room's code, for the scoreboard.
    room: ROOM.test(body.room ?? "") ? body.room : "",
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
    // Eolymp: the language it is in, and the others there are.
    language: LANGUAGE.test(s?.language ?? "") ? s.language : "",
    languages: list(s?.languages, 30).filter((l) => LANGUAGE.test(l)),
  };
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

let writes = 0;
/** Written beside and then renamed, so a crash never leaves half a file. */
async function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.${++writes}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 1));
  for (let tries = 1; ; tries++)
    try {
      return await rename(tmp, file);
    } catch (e) {
      // Windows refuses while another program, a virus scanner say, has it open.
      if (tries === 5 || !/^(EPERM|EACCES|EBUSY)$/.test(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 40 * tries));
    }
}

/** VS Code writes a drive in small letters, "c:", and settings usually do not. */
export const samePath = (a, b) => path.relative(a, b) === "";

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
  await writeJson(setFile(dir), {
    title: set.title,
    single,
    ends: set.ends,
    room: set.room,
    problems,
  });
  return {
    dir,
    file: path.join(dir, problems.find((p) => p.id === set.current).file),
    set,
  };
}

/* ---------- the practice list: a set on the site, to walk through here ---------- */

const listFile = (dir, site) => path.join(dir, META, "lists", `${site}.json`);
const LIST_MAX = 20_000;
/** As many as the page takes in one set. */
const TOPICS_MAX = 10;

/**
 * What the page sends along with a practice problem: the set you chose there and
 * every problem of that site, for the search. A row is [id, number, name, level,
 * solved, topics], the topics as "dp|math"; the page leaves them out. It makes no files;
 * picking a problem does.
 */
export function readList(list) {
  if (!["cf", "lc", "eo"].includes(list?.site) || !Array.isArray(list.all)) return null;
  const good = { cf: ID, lc: SLUG, eo: EOLYMP_ID }[list.site];
  const all = list.all
    .slice(0, LIST_MAX)
    .filter((r) => Array.isArray(r) && good.test(r[0]))
    .map((r) => [
      r[0],
      text(r[1], 12),
      text(r[2], 200),
      text(String(r[3] ?? ""), 10),
      r[4] ? 1 : 0,
      text(r[5], 500),
    ]);
  if (!all.length) return null;
  const known = new Set(all.map((r) => r[0]));
  const ids = (v) =>
    (Array.isArray(v) ? v : []).slice(0, LIST_MAX).filter((id) => known.has(id));
  return {
    site: list.site,
    label: text(list.label, 120),
    all,
    set: ids(list.set),
    topics: (Array.isArray(list.topics) ? list.topics : [])
      .filter((t) => typeof t === "string")
      .slice(0, TOPICS_MAX),
    /** Solved on the day it came, and that day. */
    today: { day: dayOf(), ids: ids(list.today) },
    /** When it was fetched, in ms. */
    at: Date.now(),
  };
}

/** Where the site has every problem, for anyone; the set each site begins with. */
const SOURCES = {
  cf: { url: "https://jcbnesh.com/api/grind/problems", first: { from: 800, to: 900 } },
  lc: { url: "https://jcbnesh.com/api/lc/problems", first: { level: "" } },
  eo: { url: "https://jcbnesh.com/api/eo/problems", first: { from: 100, to: 700 } },
};

/**
 * A site's list without the page. What only the page knows stays from `old`, the list
 * that was here: your ticks and the set you chose. Throws when nothing useful came.
 */
export function listOf(site, problems, old = null) {
  const rows = Array.isArray(problems) ? problems : [];
  const solved = new Set((old?.all ?? []).filter((r) => r[4]).map((r) => r[0]));
  const tick = (id) => (solved.has(id) ? 1 : 0);
  // In the order of the page: easiest first, then what most people solved.
  const all =
    site === "lc"
      ? rows
          .filter((p) => !p.paid)
          .sort(
            (a, b) =>
              DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty) ||
              b.acRate - a.acRate,
          )
          .map((p) => [p.slug, p.id, p.title, p.difficulty, tick(p.slug), tagsOf(p)])
      : rows
          .toSorted((a, b) => a.rating - b.rating || b.solvedCount - a.solvedCount)
          .map((p) => [
            p.id,
            site === "eo" ? p.index : p.id,
            p.name,
            p.rating || "",
            tick(p.id),
            tagsOf(p),
          ]);
  const list = readList({ ...old, site, all });
  if (!list) throw new Error("The list of problems came back empty. Try again.");
  if (old?.today) list.today = old.today;
  if (!old?.label) return chooseSet(list, SOURCES[site].first);
  // New problems belong in it too, unless it was cut short on the page or made there
  // in a way its label does not tell.
  const again = chooseSet(old, {});
  const same = again.label === old.label && again.set.length === old.set.length;
  return same ? chooseSet(list, {}) : list;
}
const tagsOf = (p) => (Array.isArray(p.tags) ? p.tags.join("|") : "");

/** The page sends no topics: they stay from the list that was here. */
export function keepTopics(list, old) {
  const had = new Map((old?.all ?? []).map((r) => [r[0], r[5]]));
  return {
    ...list,
    all: list.all.map((r) => (r[5] ? r : [...r.slice(0, 5), had.get(r[0]) ?? ""])),
  };
}
export const hasTopics = (list) => list.all.some((r) => r[5]);

export async function fetchProblems(site, get = fetch) {
  const r = await get(SOURCES[site].url, { signal: AbortSignal.timeout(90_000) }).catch(
    () => null,
  );
  if (!r?.ok)
    throw new Error(
      "The list of problems did not come. Check your internet and try again.",
    );
  return r.json();
}

export const dayOf = (at = new Date()) =>
  [at.getFullYear(), at.getMonth() + 1, at.getDate()].join("-");

export async function saveList(dir, list) {
  await mkdir(path.dirname(listFile(dir, list.site)), { recursive: true });
  await writeJson(listFile(dir, list.site), list);
}

let lastList = { key: "", list: null };
/** The list of the site this problem is on, or null. Read again only when it changed. */
export async function loadList(dir, site = "cf") {
  const file = listFile(dir, site);
  const at = await stat(file).catch(() => null);
  if (!at) return null;
  const key = `${file}|${at.mtimeMs}|${at.size}`;
  if (lastList.key !== key) lastList = { key, list: await readJson(file) };
  return lastList.list;
}

/** The problems that have a file in this folder. */
export async function problemsIn(dir) {
  const problems = (await readJson(setFile(dir)))?.problems;
  return Array.isArray(problems) ? problems : [];
}

/** What is solved of the list: as the page knew it, and since then here. */
export const solvedOf = (list, problems = []) =>
  new Set([
    ...list.all.filter((r) => r[4]).map((r) => r[0]),
    ...problems.filter((p) => p.solved).map((p) => p.id),
  ]);

/**
 * Where a problem stands in the set, and its neighbours. Outside of it, the first is
 * next. `skip`: next is the next one not solved; back is always the one before.
 */
export function placeIn(list, id, { solved = new Set(), skip = false } = {}) {
  const at = list.set.indexOf(id);
  return {
    at: at + 1,
    of: list.set.length,
    label: list.label,
    previous: at > 0 ? list.set[at - 1] : "",
    next: list.set.slice(at + 1).find((x) => !skip || !solved.has(x)) ?? "",
    solved: list.set.filter((x) => solved.has(x)).length,
  };
}

/** The next ones not solved, for getting them ready. */
export const aheadOf = (list, id, solved, count) =>
  list.set
    .slice(list.set.indexOf(id) + 1)
    .filter((x) => !solved.has(x))
    .slice(0, count);

/** Any of the set that is not solved and not this one; "" when there is none. */
export function randomOf(list, id, solved, random = Math.random) {
  const left = list.set.filter((x) => x !== id && !solved.has(x));
  return left[Math.floor(random() * left.length)] ?? "";
}

const DIFFICULTIES = ["Easy", "Medium", "Hard"];
/** What a set can be made of: ratings, or LeetCode's difficulties. */
export const levelsOf = (list) =>
  list.site === "lc"
    ? DIFFICULTIES
    : [...new Set(list.all.map((r) => Number(r[3])).filter((n) => n > 0))].sort(
        (a, b) => a - b,
      );

/** What a set was made with, read from its label: "800–900 · math, dp". */
export function choiceOf(list) {
  const [band, more = ""] = list.label.split(" · ");
  const known = new Set(list.all.flatMap((r) => (r[5] ? r[5].split("|") : [])));
  const topics = (list.topics?.length ? list.topics : more.split(", ")).filter((t) =>
    known.has(t),
  );
  if (list.site === "lc")
    return { level: DIFFICULTIES.includes(band) ? band : "", topics };
  const [, from = "", to = from] = /^(\d+)(?:–(\d+))?$/.exec(band) ?? [];
  return { from, to, topics };
}

/** As on the page: any of the topics, on LeetCode all of them. */
function hasThem(list, topics) {
  if (!topics.length) return () => true;
  const way = list.site === "lc" ? "every" : "some";
  return (r) => {
    const its = (r[5] ?? "").split("|");
    return topics[way]((t) => its.includes(t));
  };
}
const inBand = (list, { from, to, level }) => {
  if (list.site === "lc") return (r) => !level || r[3] === level;
  const [a, b] = [Number(from) || 0, Number(to) || 0].sort((x, y) => x - y);
  return (r) => Number(r[3]) >= a && Number(r[3]) <= b;
};

/** The topics to choose from: [name, how many problems with it, chosen]. */
export function topicsOf(list) {
  const choice = choiceOf(list);
  const chosen = new Set(choice.topics);
  const rows = list.all.filter(inBand(list, choice));
  const all = new Map();
  const left = new Map();
  const fits = list.site === "lc" ? hasThem(list, choice.topics) : () => true;
  for (const r of rows) {
    if (!r[5]) continue;
    const add = fits(r) ? 1 : 0;
    for (const t of r[5].split("|")) {
      all.set(t, (all.get(t) ?? 0) + 1);
      left.set(t, (left.get(t) ?? 0) + add);
    }
  }
  for (const t of chosen) if (!all.has(t)) all.set(t, 0);
  // By all of them, so nothing changes places while you choose.
  return [...all]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([t]) => [t, left.get(t) ?? 0, chosen.has(t)])
    .filter(([, n, on]) => n || on);
}

/** Another set out of the same problems, in the page's order; what is left out stays. */
export function chooseSet(list, choice) {
  const now = { ...choiceOf(list), ...choice };
  if (list.site === "lc" && !DIFFICULTIES.includes(now.level)) now.level = "";
  const topics = (Array.isArray(now.topics) ? now.topics : [])
    .filter((t) => list.all.some((r) => `|${r[5]}|`.includes(`|${t}|`)))
    .slice(0, TOPICS_MAX);
  const [a, b] = [Number(now.from) || 0, Number(now.to) || 0].sort((x, y) => x - y);
  const band =
    list.site === "lc"
      ? now.level || "All difficulties"
      : a === b
        ? `${a}`
        : `${a}–${b}`;
  return {
    ...list,
    label: topics.length ? `${band} · ${topics.join(", ")}` : band,
    topics,
    set: list.all
      .filter(inBand(list, now))
      .filter(hasThem(list, topics))
      .map((r) => r[0]),
  };
}

/** By number or name, the set first, as on the site; with nothing typed, the set from here on. */
export function searchList(
  list,
  query,
  { from = "", solved = new Set(), max = 40, back = 2 } = {},
) {
  const q = String(query ?? "")
    .trim()
    .toLowerCase();
  const inSet = new Set(list.set);
  let rows;
  if (q) {
    const exact = (r) => r[1].toLowerCase() === q || r[2].toLowerCase() === q;
    const rank = (r) => (exact(r) ? 0 : inSet.has(r[0]) ? 1 : 2);
    rows = list.all
      .filter((r) => r[1].toLowerCase().includes(q) || r[2].toLowerCase().includes(q))
      .map((r) => [rank(r), r])
      .sort((a, b) => a[0] - b[0])
      .map(([, r]) => r);
  } else {
    const byId = new Map(list.all.map((r) => [r[0], r]));
    const at = Math.max(0, list.set.indexOf(from) - back);
    rows = list.set.slice(at, at + max).map((id) => byId.get(id));
  }
  return rows.slice(0, max).map(([id, number, name, level, done]) => ({
    id,
    number,
    name,
    level,
    solved: Boolean(done) || solved.has(id),
    outside: !inSet.has(id),
  }));
}

/** A row as the page would send the problem; LeetCode's need its starter code too. */
export function problemOfList(list, id) {
  const row = list.all.find((r) => r[0] === id);
  if (!row || list.site === "lc") return null;
  const [, number, name, , solved] = row;
  if (list.site === "eo") return { site: "eo", id, number, name, solved: solved === 1 };
  const [, contestId, index] = /^(\d+)([A-Z]\d?)$/.exec(id);
  return { contestId: Number(contestId), index, name, solved: solved === 1 };
}

/* LeetCode's starter code, fetched ahead: a file can be made without the page. */
const headFile = (dir, id) => path.join(dir, META, "heads", `${id}.json`);
export async function saveHead(dir, problem) {
  await mkdir(path.dirname(headFile(dir, "x")), { recursive: true });
  await writeJson(headFile(dir, problem.slug), problem);
}
export const loadHead = (dir, id) => readJson(headFile(dir, id));

/** Its statement is here, so it opens without the browser. */
export const isReady = (dir, site, id) =>
  existsSync(problemFile(dir, id)) && (site !== "lc" || existsSync(headFile(dir, id)));

/** Each site's practice problems have a folder of their own. */
export const PRACTICE = {
  cf: "Codeforces practice",
  eo: "Eolymp practice",
  lc: "LeetCode practice",
};

/**
 * Before 0.12 Codeforces and Eolymp shared the folder "Practice". Moves what Grind
 * made there to the two new ones. Nothing is overwritten: a file whose name is taken
 * stays where it is, and so does everything Grind does not know. Says how many moved.
 */
export async function splitPractice(root) {
  const old = path.join(root, "Practice");
  const set = await readJson(setFile(old));
  if (!Array.isArray(set?.problems) || set.single !== true) return 0;
  // Two windows may start at once.
  const lock = path.join(old, META, "moving");
  try {
    await mkdir(lock);
  } catch {
    const made = await stat(lock).catch(() => null);
    if (!made || Date.now() - made.mtimeMs < 60_000) return 0;
  }
  let moved = 0;
  const move = async (from, to) => {
    if (!existsSync(from) || existsSync(to)) return !existsSync(from);
    await rename(from, to);
    return true;
  };
  try {
    const files = await readdir(old);
    const stay = [];
    for (const site of ["cf", "eo"]) {
      const mine = set.problems.filter((p) => (p.site ?? "cf") === site);
      if (!mine.length) continue;
      const dir = path.join(root, PRACTICE[site]);
      await mkdir(path.join(dir, META, "lists"), { recursive: true });
      const there = (await readJson(setFile(dir)))?.problems ?? [];
      for (const p of mine) {
        const stem = stemOf(String(p.file));
        let all = true;
        for (const f of files.filter((f) => langOf(f) && stemOf(f) === stem)) {
          const done = await move(path.join(old, f), path.join(dir, f));
          if (done) moved += 1;
          all &&= done;
        }
        if (all) await move(problemFile(old, p.id), problemFile(dir, p.id));
        else stay.push(p);
        const had = there.find((x) => x.id === p.id);
        if (had) had.solved ||= p.solved;
        else if (all) there.push(p);
      }
      await writeJson(setFile(dir), {
        title: PRACTICE[site],
        single: true,
        ends: 0,
        room: "",
        problems: there,
      });
      await move(listFile(old, site), listFile(dir, site));
    }
    if (stay.length) await writeJson(setFile(old), { ...set, problems: stay });
    else await rm(setFile(old), { force: true });
  } finally {
    // Only what is empty goes.
    for (const d of [lock, path.join(old, META, "lists"), path.join(old, META), old])
      await rmdir(d).catch(() => {});
  }
  return moved;
}

/** Makes the file of one more practice problem, in this language when it can be. */
export async function addProblem(dir, problem, ext) {
  const set = readSet({
    title: path.basename(dir),
    lang: LANGS[ext]?.id,
    single: true,
    problems: [problem],
  });
  return createSet(path.dirname(dir), set);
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
    room: ROOM.test(set.room ?? "") ? set.room : "",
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
