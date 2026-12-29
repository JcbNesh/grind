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

/* The set you chose on the site: one back, one on, and a search over all of it. */
const field = el("input", {
  type: "search",
  id: "find",
  placeholder: "Search problem or ID",
  ariaLabel: "Search problem or ID",
  autocomplete: "off",
  spellcheck: false,
});
const found = el("ul", { className: "found", hidden: true });
let marked = 0;
const ask = () => vscode.postMessage({ type: "search", query: field.value });
const shut = () => (found.hidden = true);
function mark(to) {
  const rows = [...found.querySelectorAll("button")];
  if (!rows.length) return;
  marked = Math.min(rows.length - 1, Math.max(0, to));
  for (const [i, b] of rows.entries()) b.classList.toggle("on", i === marked);
  rows[marked].scrollIntoView({ block: "nearest" });
}
function choose(id) {
  shut();
  field.value = "";
  field.blur();
  vscode.postMessage({ type: "pick", id });
}
function showFound({ query, rows }) {
  if (query !== field.value || document.activeElement !== field) return;
  found.replaceChildren(
    ...rows.map((r) => {
      const b = el(
        "button",
        { title: r.name, onclick: () => choose(r.id) },
        el("span", { className: "ok tick", textContent: r.solved ? "✓" : "" }),
        el("span", { className: "muted no", textContent: r.number }),
        el("span", { className: "name", textContent: r.name }),
        el("span", {
          className: "muted",
          textContent: r.outside ? `${r.level} · not in set` : r.level,
        }),
      );
      return el("li", {}, b);
    }),
  );
  if (!rows.length)
    found.append(
      el("li", { className: "muted none", textContent: "No problem matches." }),
    );
  found.hidden = false;
  mark(0);
}
field.oninput = ask;
field.onfocus = ask;
field.onkeydown = (e) => {
  if (e.key === "Escape")
    return field.value ? ((field.value = ""), ask()) : field.blur();
  if (found.hidden) return;
  if (e.key === "ArrowDown") mark(marked + 1);
  else if (e.key === "ArrowUp") mark(marked - 1);
  else if (e.key === "Enter") found.querySelectorAll("button")[marked]?.click();
  else return;
  e.preventDefault();
};
// Before the field loses the focus, so a press on a row still counts.
found.onmousedown = (e) => e.preventDefault();
field.onblur = shut;

const arrow = (way, textContent, title, on) =>
  el("button", {
    textContent,
    title,
    ariaLabel: title,
    disabled: !on,
    onclick: () => vscode.postMessage({ type: "step", way }),
  });
const navRow = (nav) =>
  el(
    "div",
    { className: "nav" },
    arrow("previous", "‹", "Previous problem", nav.previous),
    el("span", {
      className: "place",
      textContent: `${nav.at || "–"} / ${nav.of}`,
      title: nav.at ? `Your set: ${nav.label}` : `Not in your set: ${nav.label}`,
    }),
    arrow("next", "›", "Next problem", nav.next),
    el("div", { className: "search" }, field, found),
  );

/** What the loading does, and what to do when it failed. */
function loadRow(load) {
  if (load.busy)
    return el("p", { className: "muted", role: "status", textContent: load.text });
  return el(
    "div",
    { className: "failed", role: "alert" },
    el("p", { textContent: load.text }),
    el("button", {
      textContent: "Try again",
      onclick: () => vscode.postMessage({ type: "reload" }),
    }),
    /^No Grind tab/.test(load.text)
      ? el("button", {
          textContent: "Open Grind in Chrome",
          onclick: () => vscode.postMessage({ type: "grind" }),
        })
      : "",
  );
}

let last = "";
function show({ title, problem, problems, statement, ends, nav, load, fontSize }) {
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
  if (!statement && !load)
    body.append(
      el("p", { className: "muted", textContent: "The statement is not here yet." }),
      el("button", {
        textContent: "Load it",
        onclick: () => vscode.postMessage({ type: "reload" }),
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
  // Redrawing must not take the cursor out of the search.
  const typing = document.activeElement === field;
  app.replaceChildren(
    el(
      "div",
      { className: "top" },
      el("span", {
        className: "muted",
        textContent: nav ? `${title} · ${nav.label}` : title,
      }),
      clock,
      el("button", {
        textContent: "⟳",
        title: "Load the problem and its tests again",
        ariaLabel: "Load the problem and its tests again",
        disabled: Boolean(load?.busy),
        onclick: () => vscode.postMessage({ type: "reload" }),
      }),
      font(-1, "A−", "Smaller text"),
      font(1, "A+", "Larger text"),
    ),
    nav ? navRow(nav) : "",
    problems.length > 1 ? tabs : "",
    load ? loadRow(load) : "",
    el("h1", {
      textContent: `${problem.number ?? (nav ? problem.id : problem.index)}. ${problem.name}`,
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
  if (typing) field.focus();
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
addEventListener("message", (e) =>
  e.data.type === "found" ? showFound(e.data) : show(e.data),
);
vscode.postMessage({ type: "ready" });
