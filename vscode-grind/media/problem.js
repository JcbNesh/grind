/* The statement. Its HTML was rebuilt from an allow-list on the Grind page, and this page's policy lets no script in it run. */
const vscode = acquireVsCodeApi();
const app = document.getElementById("app");

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
}

const font = (by, textContent, title) =>
  el("button", {
    textContent,
    title,
    ariaLabel: title,
    onclick: () => vscode.postMessage({ font: by }),
  });

/** A sample's input; test cases take turns in the shading. */
function inputBox({ input, cases }) {
  const pre = el("pre");
  if (!cases?.length) pre.textContent = input;
  else
    for (const [i, line] of input.split("\n").entries())
      pre.append(
        el("span", {
          className: cases[i] % 2 ? "line st-case" : "line",
          textContent: line || " ",
        }),
      );
  return pre;
}

/* The round's or race's time. */
const clock = el("span", { className: "ok clock", role: "timer" });
let until = 0;
function tick() {
  const left = Math.ceil((until - Date.now()) / 1000);
  const two = (n) => String(n).padStart(2, "0");
  const h = Math.floor(left / 3600);
  const m = Math.floor(left / 60) % 60;
  // A folder opened days later says nothing about its round.
  clock.textContent =
    left > 0
      ? `${h ? `${h}:${two(m)}` : m}:${two(left % 60)}`
      : until && left > -6 * 3600
        ? "Time is up"
        : "";
}
setInterval(tick, 1000);

let last = "";
function show({ title, problem, problems, statement, ends, fontSize }) {
  document.body.style.fontSize = `${fontSize}px`;
  until = ends;
  tick();
  const site = { lc: "LeetCode", eo: "Eolymp" }[problem.site] ?? "Codeforces";
  const oneRound = problems.every(
    (p) => p.contestId && p.contestId === problems[0].contestId,
  );
  const tabs = el("nav", { className: "tabs", ariaLabel: "Problems" });
  for (const p of problems) {
    const b = el("button", {
      textContent: p.site ? p.number : oneRound ? p.index : p.id,
      title: p.name,
      onclick: () => vscode.postMessage({ open: p.id }),
    });
    if (p.solved) b.append(el("span", { className: "ok", textContent: " ✓" }));
    if (p.id === problem.id) b.setAttribute("aria-current", "true");
    tabs.append(b);
  }
  const limits = [
    statement?.difficulty,
    statement?.timeLimit && `Time limit ${statement.timeLimit}`,
    statement?.memoryLimit && `memory limit ${statement.memoryLimit}`,
    statement?.files && `files ${statement.files}`,
  ].filter(Boolean);
  const body = el("div", { className: "statement" });
  if (!statement)
    body.append(
      el("p", {
        className: "muted",
        textContent:
          "The statement is not here yet. If it does not come, press VS Code on the page again.",
      }),
    );
  const sections = (after) => {
    for (const s of statement?.sections ?? []) {
      if (Boolean(s.after) !== after) continue;
      if (s.title) body.append(el("h2", { textContent: s.title }));
      body.append(el("div", { innerHTML: s.html }));
    }
  };
  sections(false);
  if (statement?.samples.length) body.append(el("h2", { textContent: "Examples" }));
  for (const s of statement?.samples ?? [])
    body.append(
      el(
        "div",
        { className: "sample" },
        el(
          "div",
          {},
          el("p", { className: "cap muted", textContent: "Input" }),
          inputBox(s),
        ),
        el(
          "div",
          {},
          el("p", { className: "cap muted", textContent: "Output" }),
          el("pre", { textContent: s.output }),
        ),
      ),
    );
  // As on Codeforces, the note is below the examples.
  sections(true);
  app.replaceChildren(
    el(
      "div",
      { className: "top" },
      el("span", { className: "muted", textContent: title }),
      clock,
      font(-1, "A−", "Smaller text"),
      font(1, "A+", "Larger text"),
    ),
    problems.length > 1 ? tabs : "",
    el("h1", {
      textContent: `${problem.number ?? problem.index}. ${problem.name}`,
    }),
    el(
      "p",
      { className: "muted" },
      limits.length ? `${limits.join(", ")} · ` : "",
      el("button", {
        className: "link",
        textContent: `Open on ${site}`,
        onclick: () => vscode.postMessage({ link: true }),
      }),
    ),
    body,
  );
  if (last !== title + problem.id) scrollTo(0, 0);
  last = title + problem.id;
}

app.replaceChildren(
  el("p", {
    className: "muted",
    textContent:
      "No problem is open. On jcbnesh.com/grind, open a problem, contest or room and press VS Code.",
  }),
);
addEventListener("message", (e) => show(e.data));
vscode.postMessage({ type: "ready" });
