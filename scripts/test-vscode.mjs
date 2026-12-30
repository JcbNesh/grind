/** The VS Code extension's own logic, without VS Code: npm run test:vscode */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { openBridge } from "../vscode-grind/bridge.js";
import {
  leetCode,
  readEolympVerdict,
  readRun,
  readVerdict,
} from "../vscode-grind/leetcode.js";
import {
  PRACTICE,
  addProblem,
  aheadOf,
  apiVerdict,
  choiceOf,
  chooseSet,
  countdown,
  createSet,
  extsOf,
  fetchProblems,
  findProblem,
  hasTopics,
  isReady,
  keepTopics,
  leetcodeLang,
  levelsOf,
  limitMs,
  listOf,
  loadList,
  markSolved,
  placeIn,
  problemOfList,
  problemsIn,
  randomOf,
  readList,
  readSet,
  readStatement,
  runTests,
  safeName,
  sameOutput,
  samePath,
  saveList,
  searchList,
  solvedOf,
  splitPractice,
  starterOf,
  switchLanguage,
  topicsOf,
  saveMyTests,
  saveStatement,
  verdictText,
} from "../vscode-grind/core.js";

const root = await mkdtemp(path.join(tmpdir(), "grind-test-"));
after(() => rm(root, { recursive: true, force: true }));
const p = (contestId, index, name) => ({ contestId, index, name });
const python = process.env.PYTHON ?? "python";

test("names are safe on every system and cannot leave the folder", () => {
  assert.equal(safeName('A - Who? "Me" <3 / you|*'), "A - Who Me 3 you");
  for (const bad of ["../../evil", "..", "C:\\x", "a/b", "...", "x\u202e.py"])
    assert.ok(!/[\\/:\u202e]|^\.\.?$/.test(safeName(bad)), bad);
  assert.equal(safeName(""), "Untitled");
  assert.equal(safeName("con"), "con_");
  assert.equal(safeName("Round 1."), "Round 1");
  assert.ok(safeName("я".repeat(300)).length <= 80);
});

test("the page's list is checked", () => {
  assert.throws(() => readSet({ problems: [] }));
  assert.throws(() => readSet({ problems: [p("../1", "A", "x"), p(1, "../A", "x")] }));
  const s = readSet({
    title: "R",
    current: "1B",
    problems: [p(1, "A", "x"), p(1, "A", "x"), p(1, "B", "y")],
  });
  assert.deepEqual([s.problems.length, s.current], [2, "1B"]);
  assert.equal(readSet({ problems: [p(1, "A", "x")], current: "9Z" }).current, "1A");
});

test("one file per problem, and code is never overwritten", async () => {
  const set = readSet({
    title: "Round 1",
    problems: [p(1, "A", "One: two"), p(1, "B2", "Three")],
  });
  const made = await createSet(root, set);
  assert.deepEqual((await readdir(made.dir)).sort(), [
    ".grind",
    "A - One two.py",
    "B2 - Three.py",
  ]);
  await writeFile(made.file, "print(1)");
  await saveStatement(
    made.dir,
    "1A",
    readStatement({ samples: [{ input: "1", output: "1" }] }),
  );
  await saveMyTests(made.dir, "1A", [{ input: "5", output: null }]);
  await createSet(root, set);
  await saveStatement(made.dir, "1A", readStatement({ timeLimit: "1 second" }));
  assert.equal(await readFile(made.file, "utf8"), "print(1)");
  const found = await findProblem(made.file);
  assert.equal(found.problem.id, "1A");
  assert.equal(found.statement.timeLimit, "1 second");
  assert.deepEqual(found.mine, [{ input: "5", output: null }], "own tests survive");
  assert.equal(await findProblem(path.join(root, "other.py")), null);
});

test("problems of many rounds get their round in the name; your template is used", async () => {
  await writeFile(path.join(root, "template.py"), "# mine\n");
  const made = await createSet(
    root,
    readSet({
      title: "Room XESG",
      problems: [p(546, "A", "Soldier"), p(987, "A", "Gauntlet")],
    }),
  );
  assert.ok((await readdir(made.dir)).includes("546A - Soldier.py"));
  assert.equal(await readFile(made.file, "utf8"), "# mine\n");
});

test("problems opened one by one: number in the name, no set", async () => {
  const one = (id, index, name, lang) =>
    createSet(
      root,
      readSet({
        title: "Practice",
        single: true,
        lang,
        problems: [p(id, index, name)],
      }),
    );
  const a = await one(4, "A", "Watermelon", "cpp");
  const b = await one(71, "A", "Mr. Long", "kotlin");
  assert.deepEqual(
    [path.basename(a.file), path.basename(b.file)],
    ["4A - Watermelon.cpp", "71A - Mr. Long.kt"],
  );
  assert.match(await readFile(a.file, "utf8"), /int main/);
  assert.equal((await findProblem(b.file)).single, true);
});

test("a practice set: walked through and searched, a file only for what is picked", async () => {
  const list = readList({
    site: "cf",
    label: "800–900",
    set: ["4A", "71A", "231A", "9999Z9", "../x"],
    all: [
      ["4A", "4A", "Watermelon", 800, 1],
      ["71A", "71A", "Way Too Long Words", 800, 0],
      ["231A", "231A", "Team", 800, 0],
      ["617A", "617A", "Elephant", 800, 0],
      ["1617A", "1617A", "Forbidden Subsequence", 1700, 0],
      ["../../x", "1", "bad id", 800, 0],
      "nonsense",
    ],
  });
  assert.deepEqual([list.all.length, list.set], [5, ["4A", "71A", "231A"]]);
  assert.equal(readList({ site: "xx", all: [] }), null);
  assert.equal(readList(undefined), null);

  const { at, of, previous, next } = placeIn(list, "71A");
  assert.deepEqual([at, of, previous, next], [2, 3, "4A", "231A"]);
  assert.deepEqual(
    [
      placeIn(list, "4A").previous,
      placeIn(list, "231A").next,
      placeIn(list, "617A").next,
    ],
    ["", "", "4A"],
  );
  const solved = solvedOf(list, [
    { id: "71A", solved: true },
    { id: "231A", solved: false },
  ]);
  assert.deepEqual([...solved].sort(), ["4A", "71A"]);
  const skipping = placeIn(list, "4A", { solved, skip: true });
  assert.deepEqual([skipping.next, skipping.solved], ["231A", 2]);
  assert.equal(placeIn(list, "231A", { solved, skip: true }).previous, "71A");
  assert.deepEqual(aheadOf(list, "4A", solved, 10), ["231A"]);
  assert.equal(randomOf(list, "4A", solved), "231A");
  assert.equal(randomOf(list, "231A", solved), "");
  assert.deepEqual(levelsOf(list), [800, 1700]);
  const other = chooseSet(list, { from: "1700", to: "900" });
  assert.deepEqual([other.label, other.set], ["900–1700", ["1617A"]]);
  assert.equal(chooseSet(list, { from: 800, to: 800 }).label, "800");
  const easy = readList({
    site: "lc",
    all: [
      ["two-sum", "1", "Two Sum", "Easy", 0],
      ["add-two", "2", "Add Two", "Medium", 0],
    ],
  });
  assert.deepEqual(chooseSet(easy, { level: "Medium" }).set, ["add-two"]);
  assert.equal(chooseSet(easy, { level: "" }).label, "All difficulties");
  const ids = (q, more) => searchList(list, q, more).map((r) => r.id);
  assert.deepEqual(ids("617a"), ["617A", "1617A"], "the exact number first");
  assert.deepEqual(ids("wa"), ["4A", "71A"]);
  assert.equal(ids("elephant")[0], "617A", "so is the exact name");
  assert.deepEqual(ids("", { from: "231A" }), ["4A", "71A", "231A"]);
  const [team] = searchList(list, "team", { solved: new Set(["231A"]) });
  assert.deepEqual([team.solved, team.outside], [true, false]);

  const { dir } = await createSet(
    root,
    readSet({
      title: "Walk",
      single: true,
      lang: "cpp",
      problems: [p(4, "A", "Watermelon")],
    }),
  );
  await saveList(dir, list);
  assert.deepEqual((await loadList(dir)).set, list.set);
  assert.equal(await loadList(dir, "eo"), null);
  const files = async () => (await readdir(dir)).filter((f) => !f.startsWith("."));
  assert.deepEqual(await files(), ["4A - Watermelon.cpp"]);
  const made = await addProblem(dir, problemOfList(list, "617A"), ".cpp");
  assert.deepEqual((await files()).sort(), [
    "4A - Watermelon.cpp",
    "617A - Elephant.cpp",
  ]);
  const found = await findProblem(made.file);
  assert.deepEqual(
    [found.single, found.problem.contestId, found.problems.length],
    [true, 617, 2],
  );
  assert.deepEqual(
    problemOfList(
      readList({ site: "eo", all: [["eo66629", "12336", "X", 900, 0]] }),
      "eo66629",
    ),
    {
      site: "eo",
      id: "eo66629",
      number: "12336",
      name: "X",
      solved: false,
    },
  );
});

test("a site's list without the page: the page's order, your ticks and set stay", async () => {
  const cf = (id, rating, solvedCount) => ({ id, name: `N${id}`, rating, solvedCount });
  const now = [
    cf("4A", 800, 10),
    cf("71A", 800, 90),
    cf("1B", 1600, 5),
    cf("9A", 900, 1),
  ];
  const first = listOf("cf", now);
  assert.deepEqual([first.label, first.set], ["800–900", ["71A", "4A", "9A"]]);
  assert.deepEqual(first.all[0], ["71A", "71A", "N71A", "800", 0, ""]);
  assert.ok(Date.now() - first.at < 5000);
  assert.equal(now[0].id, "4A", "what came is left as it was");

  const old = readList({
    site: "cf",
    label: "1600",
    set: ["1B"],
    all: [
      ["1B", "1B", "N1B", 1600, 1],
      ["4A", "4A", "N4A", 800, 1],
    ],
    today: ["4A"],
  });
  const again = listOf("cf", [...now, cf("2C", 1600, 99)], old);
  assert.deepEqual([again.label, again.set], ["1600", ["2C", "1B"]], "new ones join");
  assert.deepEqual([...solvedOf(again)].sort(), ["1B", "4A"]);
  assert.deepEqual(again.today.ids, ["4A"]);
  const topic = listOf("cf", now, {
    ...old,
    label: "800–1600 · math",
    set: ["1B", "4A"],
  });
  assert.deepEqual([topic.label, topic.set], ["800–1600 · math", ["1B", "4A"]]);

  const lc = (slug, id, difficulty, acRate, paid = false) => ({
    ...{ slug, id, title: slug, difficulty, acRate, paid },
  });
  const easy = [
    lc("c", "3", "Hard", 9),
    lc("a", "1", "Easy", 1),
    lc("b", "2", "Easy", 5),
  ];
  const leet = listOf("lc", [...easy, lc("d", "4", "Easy", 9, true)]);
  assert.deepEqual([leet.label, leet.set], ["All difficulties", ["b", "a", "c"]]);
  const hard = listOf("lc", easy, chooseSet(leet, { level: "Hard" }));
  assert.deepEqual([hard.label, hard.set], ["Hard", ["c"]]);

  const eo = { id: "eo66629", index: "12336", name: "X", rating: 300, solvedCount: 1 };
  assert.deepEqual(listOf("eo", [eo]).all, [["eo66629", "12336", "X", "300", 0, ""]]);
  assert.throws(() => listOf("cf", { error: "x" }), /came back empty/);

  const answer = (ok) => async (url) => ({ ok, json: async () => url });
  assert.equal(
    await fetchProblems("lc", answer(true)),
    "https://jcbnesh.com/api/lc/problems",
  );
  await assert.rejects(fetchProblems("lc", answer(false)), /did not come/);
  await assert.rejects(
    fetchProblems("eo", () => Promise.reject(new Error("offline"))),
    /Check your internet/,
  );
  assert.deepEqual(await problemsIn(path.join(root, "nothing here")), []);
});

test("topics: any of them, on LeetCode all, and they last", () => {
  const cf = (id, rating, tags) => ({ id, name: id, rating, solvedCount: 1, tags });
  const now = [
    cf("1A", 800, ["math", "dp"]),
    cf("2A", 800, ["dp"]),
    cf("3A", 900, ["trees"]),
    cf("4A", 1500, ["math", "2-sat"]),
  ];
  const all = listOf("cf", now);
  assert.deepEqual(topicsOf(all), [
    ["dp", 2, false],
    ["math", 1, false],
    ["trees", 1, false],
  ]);
  const two = chooseSet(all, { topics: ["math", "trees", "no such"] });
  assert.deepEqual([two.label, two.set], ["800–900 · math, trees", ["1A", "3A"]]);
  assert.deepEqual(topicsOf(two)[1], ["math", 1, true]);
  // The ratings change, the topics stay, and the other way round.
  const up = chooseSet(two, { from: 1500, to: 1600 });
  assert.deepEqual([up.label, up.set], ["1500–1600 · math, trees", ["4A"]]);
  assert.deepEqual(
    topicsOf(up).at(-1),
    ["trees", 0, true],
    "a chosen one stays in sight",
  );
  assert.equal(chooseSet(up, { topics: [] }).label, "1500–1600");
  assert.deepEqual(chooseSet(two, { from: 1600, to: 1600 }).set, []);
  // A day later: the new problem is in the set too.
  const later = listOf("cf", [...now, cf("5A", 900, ["math"])], two);
  assert.deepEqual(
    [later.label, later.set],
    ["800–900 · math, trees", ["1A", "3A", "5A"]],
  );

  // The page sends no topics, but names those of its set.
  const page = readList({
    site: "cf",
    label: "800–900 · dp",
    set: ["1A", "2A"],
    all: now.map((p) => [p.id, p.id, p.name, p.rating, 0]),
  });
  assert.equal(hasTopics(page), false);
  const kept = keepTopics(page, two);
  assert.ok(hasTopics(kept));
  assert.deepEqual(choiceOf(kept), { from: "800", to: "900", topics: ["dp"] });
  assert.deepEqual(listOf("cf", now, page).set, ["1A", "2A"]);
  const cut = { ...kept, label: "800–900 · first 1", set: ["2A"] };
  assert.deepEqual(listOf("cf", now, cut).set, ["2A"], "a set cut short stays so");

  const lc = (slug, difficulty, tags) => ({
    ...{ slug, id: "1", title: slug, difficulty, acRate: 1, tags },
  });
  const leet = listOf("lc", [
    lc("a", "Easy", ["Array", "Math"]),
    lc("b", "Easy", ["Array"]),
    lc("c", "Hard", ["Array", "Math"]),
  ]);
  const both = chooseSet(leet, { level: "Easy", topics: ["Array", "Math"] });
  assert.deepEqual([both.label, both.set], ["Easy · Array, Math", ["a"]]);
  assert.deepEqual(topicsOf(both), [
    ["Array", 1, true],
    ["Math", 1, true],
  ]);
  assert.deepEqual(chooseSet(both, { level: "" }).set, ["a", "c"]);
});

test("the shared practice folder is split, and nothing is lost", async () => {
  const base = path.join(root, "split");
  const old = path.join(base, "Practice");
  const eo = { site: "eo", id: "eo8816", number: "8816", name: "Power" };
  const open = (lang, ...problems) =>
    createSet(base, readSet({ title: "Practice", single: true, lang, problems }));
  await open("python", p(4, "A", "One"));
  await open("cpp", p(4, "A", "One"));
  await open("python", { ...p(5, "B", "Two"), solved: true }, eo);
  await writeFile(path.join(old, "4A - One.py"), "mine");
  await writeFile(path.join(old, "notes.txt"), "keep");
  await saveStatement(old, "4A", readStatement({ timeLimit: "1 second" }));
  await saveMyTests(old, "eo8816", [{ input: "1", output: "2" }]);
  // The new folder has a file of that name already: yours stays where it is.
  const cf = path.join(base, PRACTICE.cf);
  await mkdir(cf, { recursive: true });
  await writeFile(path.join(cf, "5B - Two.py"), "newer");

  assert.equal(await splitPractice(base), 3);
  assert.equal(await readFile(path.join(cf, "4A - One.py"), "utf8"), "mine");
  assert.ok((await readdir(cf)).includes("4A - One.cpp"));
  assert.equal(await readFile(path.join(cf, "5B - Two.py"), "utf8"), "newer");
  assert.deepEqual((await readdir(old)).sort(), [".grind", "5B - Two.py", "notes.txt"]);
  const one = await findProblem(path.join(cf, "4A - One.py"));
  assert.deepEqual([one.statement.timeLimit, one.single], ["1 second", true]);
  const power = await findProblem(path.join(base, PRACTICE.eo, "8816 - Power.py"));
  assert.deepEqual(power.mine, [{ input: "1", output: "2" }]);
  assert.ok(isReady(cf, "cf", "4A") && !isReady(cf, "cf", "5B"));
  assert.equal(await splitPractice(base), 0, "a second time there is nothing to move");
  assert.equal(await splitPractice(path.join(base, "nowhere")), 0);
});

test(
  "the same folder, however its drive is written",
  { skip: process.platform !== "win32" },
  () => {
    assert.ok(samePath("C:\\Users\\me\\Grind", "c:\\Users\\me\\Grind"));
    assert.ok(!samePath("C:\\Users\\me\\Grind", "c:\\Users\\me\\Grind\\Practice"));
  },
);

test("a second language gets files beside the first", async () => {
  const set = (lang) =>
    readSet({ title: "Two", lang, problems: [p(9, "A", "X"), p(9, "B", "Y")] });
  const py = await createSet(root, set("python"));
  await writeFile(py.file, "print(1)");
  await createSet(root, set("cpp"));
  assert.deepEqual((await readdir(py.dir)).sort(), [
    ".grind",
    "A - X.cpp",
    "A - X.py",
    "B - Y.cpp",
    "B - Y.py",
  ]);
  const kt = await switchLanguage(py.dir, "9B", ".kt");
  assert.equal(path.basename(kt), "B - Y.kt");
  assert.match(await readFile(kt, "utf8"), /fun main/);
  const found = await findProblem(kt);
  assert.equal(found.file, kt);
  assert.deepEqual(
    found.problems.map((x) => x.file),
    ["A - X.cpp", "B - Y.kt"],
    "a tab leads to the language used last",
  );
  await switchLanguage(py.dir, "9A", ".py");
  assert.equal(await readFile(py.file, "utf8"), "print(1)", "code is kept");
  assert.equal((await findProblem(py.file)).file, py.file);
  await assert.rejects(switchLanguage(py.dir, "9A", ".exe"));
  assert.equal(readSet({ lang: "cobol", problems: [p(1, "A", "x")] }).ext, ".py");
});

/**
 * Stand-ins for compilers, so this runs without any: "compiling" copies, and the
 * "program" is Node, which runs the test's input as a script.
 */
test(
  "C++ and Kotlin are built once, then run",
  { skip: process.platform !== "win32" },
  async () => {
    const tools = path.join(root, "my tools & more");
    await mkdir(path.join(tools, "bin"), { recursive: true });
    const cmd = (name, lines) =>
      writeFile(path.join(tools, name), ["@echo off", ...lines].join("\r\n"));
    const broken = (f) => [
      `findstr BROKEN ${f} >nul && (echo ${f}:1: error: BROKEN 1>&2 & exit /b 1)`,
      `echo x>>"${path.join(root, "built.txt")}"`,
    ];
    await copyFile(process.execPath, path.join(tools, "node.exe"));
    await cmd("g++.cmd", [
      ...broken("main.cpp"),
      `copy /y "%~dp0node.exe" main.exe >nul`,
    ]);
    await cmd("kotlinc.bat", [...broken("main.kt"), "copy /y main.kt main.jar >nul"]);
    await cmd("bin/java.cmd", [`"%~dp0..\\node.exe" main.jar`]);
    const settings = {
      cpp: path.join(tools, "g++"),
      kotlin: path.join(tools, "kotlinc.bat"),
    };
    const built = async () =>
      (await readFile(path.join(root, "built.txt"), "utf8")).trim().split(/\s+/).length;
    const run = async (name, code, tests, o = {}) => {
      const file = path.join(root, name);
      await writeFile(file, code);
      return runTests(file, tests, settings, { timeLimit: "1 second", ...o });
    };
    const status = (r) => r.map((x) => x.status);

    const cpp = [
      { input: "console.log(5)", output: "5" },
      { input: "console.log(6)", output: "5" },
      { input: "process.exit(3)", output: "" },
    ];
    assert.deepEqual(status(await run("A - X & Y.cpp", "1", cpp)), [
      "ok",
      "wrong",
      "error",
    ]);
    await run("A - X & Y.cpp", "1", cpp);
    assert.equal(await built(), 1, "unchanged code is not built again");
    const bad = await run("A - X & Y.cpp", "BROKEN", cpp);
    assert.deepEqual(status(bad), ["compile"]);
    assert.match(bad[0].stderr, /main\.cpp:1: error/);
    assert.deepEqual(status(await run("A - X & Y.cpp", "2", cpp.slice(0, 1))), ["ok"]);
    assert.equal(await built(), 2);

    const home = process.env.JAVA_HOME;
    process.env.JAVA_HOME = tools;
    try {
      const kt = [{ input: "7", output: "7" }];
      const echo = "process.stdin.pipe(process.stdout)";
      assert.deepEqual(status(await run("B.kt", echo, kt)), ["ok"]);
      // Behind a .bat, the program itself has to stop too.
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 1500);
      const at = performance.now();
      assert.deepEqual(await run("B.kt", "for(;;);", kt, { signal: stop.signal }), []);
      assert.ok(performance.now() - at < 4500, "stops when asked");
    } finally {
      if (home === undefined) delete process.env.JAVA_HOME;
      else process.env.JAVA_HOME = home;
    }
  },
);

test("a missing compiler is named, with how to get it", async () => {
  for (const [name, tool] of [
    ["m.cpp", /g\+\+ was not found.*C\+\+/],
    ["m.kt", /kotlinc (was|were) not found.*Kotlin/],
    ["m.py", /python was not found.*Python/],
  ]) {
    const file = path.join(root, name);
    await writeFile(file, "x");
    const none = {
      cpp: "no-such-g++",
      kotlin: "no-such-kotlinc",
      python: "no-such-py",
    };
    await assert.rejects(runTests(file, [{ input: "", output: "" }], none, {}), tool);
  }
});

test("tests run: right, wrong, crash, endless, no expected output", async () => {
  const file = path.join(root, "s.py");
  await writeFile(
    file,
    "import sys\nn=input()\nif n=='x': raise ValueError('ə')\nif n=='loop':\n  while True: pass\nprint(n, '×', end='  \\n\\n')\n",
  );
  const run = (tests, o = {}) =>
    runTests(file, tests, { python }, { timeLimit: "1 second", ...o });
  const r = await run([
    { input: "7", output: "7 ×" },
    { input: "7", output: "8" },
    { input: "x", output: "" },
    { input: "7", output: null },
    { input: "loop", output: "" },
  ]);
  assert.deepEqual(
    r.map((x) => x.status),
    ["ok", "wrong", "error", "ran", "time"],
  );
  assert.match(r[2].stderr, /ValueError: ə/);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  assert.equal(
    (await run([{ input: "loop", output: "" }], { signal: stop.signal })).length,
    0,
  );
});

test("output rule, limits and verdict words", () => {
  assert.ok(sameOutput("1 \r\n2\n\n", "1\n2"));
  assert.ok(!sameOutput("1  2", "1 2"));
  assert.deepEqual([limitMs("2.5 seconds"), limitMs("")], [2500, 2000]);
  assert.equal(verdictText("OK", 0), "Accepted");
  assert.equal(verdictText("WRONG_ANSWER", 3), "Wrong answer on test 3");
  assert.equal(verdictText("TESTING", 0), "In queue…");
  assert.match(verdictText("OK", 0, true), /^Pretests passed/);
  assert.equal(verdictText("WRONG_ANSWER", 2, true), "Wrong answer on test 2");
  assert.deepEqual([3_909_000, 247_000, 500, -5].map(countdown), [
    "1:05:09",
    "4:07",
    "0:01",
    "0:00",
  ]);
});

test("the public API's verdict", async () => {
  const get = async () => ({
    json: async () => ({
      status: "OK",
      result: [{ id: 5, verdict: "WRONG_ANSWER", passedTestCount: 2 }],
    }),
  });
  assert.deepEqual(await apiVerdict("me", 5, get), {
    verdict: "WRONG_ANSWER",
    test: 3,
    pretests: false,
  });
  assert.equal(await apiVerdict("me", 6, get), null);
});

test("only the one with the token gets in", async () => {
  const token = "a".repeat(32);
  let idle = 0;
  const b = await openBridge({
    token,
    idle: 400,
    answer: (url, body) => ({ url, body }),
    onIdle: () => idle++,
  });
  const url = `http://127.0.0.1:${b.port}/job`;
  const post = (headers, body = "{}") => fetch(url, { method: "POST", headers, body });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ "x-grind": "b".repeat(32) })).status, 403);
  // What a web page's browser would ask first; no permission may come back.
  const ask = await fetch(url, {
    method: "OPTIONS",
    headers: {
      origin: "https://evil.example",
      "access-control-request-headers": "x-grind",
    },
  });
  assert.equal(ask.headers.get("access-control-allow-origin"), null);
  assert.equal(
    (
      await fetch(url.replace("127.0.0.1", "localhost"), {
        method: "POST",
        headers: { "x-grind": token },
      }).catch(() => ({ status: 403 }))
    ).status,
    403,
  );
  assert.deepEqual(await (await post({ "x-grind": token }, '{"a":1}')).json(), {
    url: "/job",
    body: { a: 1 },
  });
  assert.equal((await post({ "x-grind": token }, "not json")).status, 400);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(idle, 1, "closes by itself");
  await assert.rejects(post({ "x-grind": token }));
});

const twoSum = (more = {}) => ({
  site: "lc",
  slug: "two-sum",
  number: "1",
  questionId: "1",
  name: "Two Sum",
  snippets: [
    {
      lang: "python3",
      code: "class Solution:\n    def twoSum(self, nums: List[int]):\n",
    },
    { lang: "cpp", code: "class Solution {};" },
    { lang: "rust", code: "impl Solution {}" },
  ],
  ...more,
});

test("LeetCode problems: starter code, and a language the problem takes", async () => {
  const jsOnly = {
    site: "lc",
    slug: "return-length",
    number: "2703",
    questionId: "2816",
    name: "Return Length",
    snippets: [{ lang: "javascript", code: "var f = function() {};" }],
  };
  const set = (lang) =>
    readSet({
      title: "Mixed",
      lang,
      current: "two-sum",
      problems: [
        twoSum(),
        jsOnly,
        p(4, "A", "Watermelon"),
        { site: "lc", slug: "../x" },
      ],
    });
  assert.equal(set("python").problems.length, 3);
  const made = await createSet(root, set("python"));
  assert.deepEqual((await readdir(made.dir)).sort(), [
    ".grind",
    "1 - Two Sum.py",
    "2703 - Return Length.js",
    "4A - Watermelon.py",
  ]);
  const code = await readFile(made.file, "utf8");
  assert.match(code, /^from typing import \*\n\nclass Solution:/);
  const found = await findProblem(made.file);
  assert.equal(starterOf(found.problem, ".py"), code);
  assert.deepEqual(extsOf(found.problem), [".py", ".cpp"], "Rust is not offered here");
  assert.equal(leetcodeLang(found.problem, ".cpp"), "cpp");
  const cpp = await switchLanguage(made.dir, "two-sum", ".cpp");
  assert.equal(await readFile(cpp, "utf8"), "class Solution {};\n");
  await assert.rejects(switchLanguage(made.dir, "two-sum", ".kt"));
  await assert.rejects(switchLanguage(made.dir, "4A", ".js"), "not on Codeforces");
  const s = readStatement({ examples: ["[2,7]\n9", 5], params: ["nums", "target"] });
  assert.deepEqual(
    [s.examples, s.params],
    [
      ["[2,7]\n9", ""],
      ["nums", "target"],
    ],
  );
});

test("a round's end and what is solved are kept with its folder", async () => {
  const set = (more) =>
    readSet({
      title: "Live",
      ends: 1_800_000_000_000,
      problems: [{ ...p(5, "A", "X"), ...more }, p(5, "B", "Y")],
    });
  const made = await createSet(root, set({}));
  await markSolved(made.dir, "5B");
  await createSet(root, set({ solved: true }));
  const found = await findProblem(made.file);
  assert.equal(found.ends, 1_800_000_000_000);
  assert.deepEqual(
    found.problems.map((x) => x.solved),
    [true, true],
    "from here and from the page",
  );
  assert.equal(readSet({ ends: "soon", problems: [p(1, "A", "x")] }).ends, 0);
});

test("a submission without a Grind tab gets a window, a run does not", async () => {
  const key = "e".repeat(32);
  let windows = 0;
  let closed = 0;
  let door;
  const lc = leetCode({
    key,
    port: 0,
    connect: 400,
    settle: 150,
    openWindow: () => {
      windows++;
      const stop = grindTab(door, key, (j) => ({ did: j.type }));
      return () => {
        closed++;
        stop();
      };
    },
  });
  door = (await lc.listen()).port;
  await assert.rejects(lc.ask({ type: "lcRun" }), /No Grind tab/);
  assert.equal(windows, 0);
  assert.deepEqual(await lc.ask({ type: "lcSubmit" }), { did: "lcSubmit" });
  assert.deepEqual([windows, closed], [1, 1]);
  await new Promise((r) => setTimeout(r, 200));
  const stop = grindTab(door, key, (j) => ({ tab: j.type }));
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(await lc.ask({ type: "lcSubmit" }), { tab: "lcSubmit" });
  assert.equal(windows, 1, "an open tab is used silently");
  stop();
  lc.close();
});

const eolymp = (id, number, more = {}) => ({
  site: "eo",
  id: `eo${id}`,
  number: String(number),
  name: "Compliments",
  ...more,
});

test("Eolymp problems: the page's number in the name, a program to write", async () => {
  const s = readSet({
    title: "Mixed",
    lang: "kotlin",
    problems: [
      eolymp(66629, 2602, { solved: true }),
      eolymp("1/..", 1),
      eolymp(3, "../3"),
      p(1, "A", "x"),
    ],
  });
  assert.deepEqual(
    s.problems.map((x) => x.id),
    ["eo66629", "1A"],
  );
  const { file } = await createSet(path.join(root, "eolymp"), s);
  assert.equal(path.basename(file), "2602 - Compliments.kt");
  assert.match(await readFile(file, "utf8"), /^fun main/);
  const found = await findProblem(file);
  assert.deepEqual(
    [found.problem.site, found.problem.id, found.problem.solved],
    ["eo", "eo66629", true],
  );
});

test("an Eolymp contest that is on goes with its problems, until its end", () => {
  const until = 2_000_000_000;
  const read = (more) =>
    readSet({ problems: [eolymp(1, 1, { live: more })] }).problems[0].live;
  assert.deepEqual(read({ contest: "abc1", ref: "def2", until }), {
    contest: "abc1",
    ref: "def2",
    until,
  });
  assert.equal(read(undefined), null);
  assert.equal(read({ contest: "../x", ref: "def2", until }), null);
  assert.equal(read({ contest: "abc1", until }), null);
  // Not in the archive yet: known by the contest's own name and letter.
  const hidden = eolymp("judgeproblemaaaaaaaaaaaaa1", "B");
  assert.equal(readSet({ problems: [hidden] }).problems[0].number, "B");
});

test("Eolymp's verdicts, and its small window", async () => {
  const say = (status, verdict = "", score = "") => {
    const v = readEolympVerdict({ status, verdict, score });
    return [v.tone, v.text];
  };
  assert.deepEqual(say("COMPLETE", "ACCEPTED"), ["ok", "Accepted"]);
  assert.deepEqual(say("COMPLETE", "CPU_EXHAUSTED", "40 of 100 points"), [
    "bad",
    "Time limit exceeded, 40 of 100 points",
  ]);
  assert.deepEqual(say("ERROR"), ["bad", "Compilation error"]);
  assert.equal(say("TESTING")[0], "info");
  const asked = [];
  const lc = leetCode({
    key: "f".repeat(32),
    port: 0,
    connect: 150,
    settle: 60,
    openWindow: (id, type) => {
      asked.push(type);
      return () => {};
    },
  });
  await assert.rejects(lc.ask({ type: "eoSubmit" }), /No Grind tab/);
  assert.deepEqual(asked, ["eoSubmit"]);
  lc.close();
});

test("what LeetCode's judge answers", () => {
  const rows = readRun(
    {
      run_success: true,
      code_answer: ["[0,1]", "3"],
      expected_code_answer: ["[0,1]", "4"],
      compare_result: "10",
      std_output_list: ["hi\n", ""],
    },
    2,
  );
  assert.deepEqual(
    rows.map((x) => [x.status, x.expected, x.printed]),
    [
      ["ok", "[0,1]", "hi\n"],
      ["wrong", "4", ""],
    ],
  );
  assert.throws(
    () =>
      readRun(
        {
          run_success: false,
          status_msg: "Runtime Error",
          full_runtime_error: "Line 3",
        },
        1,
      ),
    /^Error: Runtime Error\nLine 3$/,
  );
  assert.throws(
    () => readRun({ run_success: false, status_msg: "Time Limit Exceeded" }, 1),
    /Time Limit Exceeded/,
  );
  const bad = readVerdict({
    status_msg: "Wrong Answer",
    total_correct: 3,
    total_testcases: 60,
    last_testcase: "[1]",
    code_output: "2",
    expected_output: "1",
  });
  assert.equal(bad.text, "Wrong Answer, 3 of 60 tests passed");
  assert.deepEqual(bad.failed, { input: "[1]", stdout: "2", expected: "1" });
  assert.equal(readVerdict({ status_msg: "Accepted" }).tone, "ok");
});

/** Plays a Grind tab. `work` answers a job; returning null loses it. */
function grindTab(port, key, work) {
  let open = true;
  const post = async (path, body) => {
    const at = performance.now();
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "x-grind": key },
      body: JSON.stringify(body),
    });
    assert.ok(performance.now() - at < 500, "never keeps the helper waiting");
    if (!r.ok) throw new Error((await r.json()).error);
    return r.json();
  };
  (async () => {
    for (; open; await new Promise((r) => setTimeout(r, 20))) {
      const { id, turn, ...job } = await post("/job", {});
      if (!id) continue;
      const data = work(job);
      if (data === null) return;
      await post("/got", { id, turn });
      const failed = data instanceof Error;
      await post(
        "/result",
        failed ? { id, ok: false, error: data.message } : { id, ok: true, data },
      );
    }
  })().catch(() => {});
  return () => (open = false);
}

test("LeetCode work goes to an open Grind tab, and to another when one dies", async () => {
  const key = "d".repeat(32);
  const quick = { key, pickUp: 200, connect: 900 };
  const lc = leetCode({ ...quick, port: 0 });
  await assert.rejects(lc.ask({ n: 1 }), /No Grind tab is connected/);
  const { port } = await lc.listen();
  assert.equal((await lc.listen()).port, port, "one door per window");

  const done = [];
  const answer = (j) => {
    done.push(j.n);
    return j.n === 9 ? new Error("no") : { n: j.n * 2 };
  };
  const close = grindTab(port, key, answer);
  assert.deepEqual(await Promise.all([lc.ask({ n: 1 }), lc.ask({ n: 2 })]), [
    { n: 2 },
    { n: 4 },
  ]);
  await assert.rejects(lc.ask({ n: 9 }), /^Error: no$/);

  // A second VS Code window finds the port taken and asks through the first.
  const second = leetCode({ ...quick, port });
  assert.deepEqual(await second.ask({ n: 3 }), { n: 6 });
  await assert.rejects(second.ask({ n: 9 }), /^Error: no$/);
  close();
  await new Promise((r) => setTimeout(r, 60));

  // A tab that takes the work and dies: the next one does it, once.
  grindTab(port, key, () => null);
  const late = lc.ask({ n: 5 });
  await new Promise((r) => setTimeout(r, 100));
  const closeAlso = grindTab(port, key, answer);
  assert.deepEqual(await late, { n: 10 });
  assert.deepEqual(done, [1, 2, 9, 3, 9, 5]);

  // The first window closes: the second takes the door over.
  lc.close();
  assert.deepEqual(await second.ask({ n: 6 }), { n: 12 });
  closeAlso();
  second.close();
});

test("the extension the setup page offers is the one in this folder", () => {
  execFileSync(process.execPath, ["scripts/build-vscode.mjs", "--check"]);
});
