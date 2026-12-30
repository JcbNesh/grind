/* The statement. Its HTML was rebuilt from an allow-list on the Grind page, and this page's policy lets no script in it run. */
const vscode = acquireVsCodeApi();
const app = document.getElementById("app");

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(Boolean));
  return e;
}

/** A drawn arrow: the fonts' own are small and sit too low. */
function chevron(way) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "chevron");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    { left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", down: "M5 9l7 7 7-7" }[way],
  );
  svg.append(path);
  return svg;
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
const clock = el("span", { className: "clock", role: "timer" });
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

/* The three sites: each opens the list of its problems, here in the panel. */
const SITES = { cf: "Codeforces", lc: "LeetCode", eo: "Eolymp" };
function siteRow(now, back) {
  const row = el("nav", { className: "sites", ariaLabel: "Problems of a site" });
  for (const [site, textContent] of Object.entries(SITES)) {
    const b = el("button", {
      textContent,
      title: `Problems of ${textContent}`,
      className: site === now ? "on" : "",
      onclick: () => vscode.postMessage({ type: "site", site }),
    });
    if (site === now) b.setAttribute("aria-current", "true");
    row.append(b);
  }
  if (back)
    row.append(
      el("button", {
        className: "link back",
        textContent: `Back to ${back}`,
        onclick: () => vscode.postMessage({ type: "site", site: "" }),
      }),
    );
  return row;
}

/* The set you chose: one back, one on, the whole of it in a menu, and a search. */
const field = el("input", {
  type: "search",
  id: "find",
  placeholder: "Search problem or ID",
  ariaLabel: "Search problem or ID",
  autocomplete: "off",
  spellcheck: false,
});
const found = el("ul", { className: "rows" });
const drop = el("div", { className: "drop", hidden: true }, found);
let marked = 0;
/** A site's list is on screen: the search works in it, without a box of its own. */
let listed = null;
const listRows = el("ul", { className: "rows" });
const rowsNow = () => (listed ? listRows : found);
const ask = () => {
  if (listed && !field.value.trim()) return drawListed();
  if (field.value.trim()) vscode.postMessage({ type: "search", query: field.value });
  else drop.hidden = true;
};
function mark(to) {
  const rows = [...rowsNow().querySelectorAll("button")];
  if (!rows.length) return;
  marked = Math.min(rows.length - 1, Math.max(0, to));
  for (const [i, b] of rows.entries()) b.classList.toggle("on", i === marked);
  rows[marked].scrollIntoView({ block: "nearest" });
}
function choose(id) {
  drop.hidden = true;
  closeMenu();
  field.value = "";
  field.blur();
  vscode.postMessage({ type: "pick", id });
}
const rowsOf = (rows, now) =>
  rows.map((r) =>
    el(
      "li",
      {},
      el(
        "button",
        {
          title: r.name,
          className: r.id === now ? "now" : "",
          onclick: () => choose(r.id),
        },
        el("span", { className: "tick", textContent: r.solved ? "✓" : "" }),
        el("span", { className: "muted no", textContent: r.number }),
        el("span", { className: "name", textContent: r.name }),
        el("span", {
          className: "level",
          textContent: r.outside && !listed ? `${r.level} · not in set` : r.level,
        }),
      ),
    ),
  );
function showFound({ query, rows }) {
  if (query === null) {
    if (menu.hidden) return;
    inMenu.replaceChildren(...rowsOf(rows, nowId));
    inMenu.querySelector(".now")?.scrollIntoView({ block: "center" });
    return;
  }
  if (query !== field.value || (!listed && document.activeElement !== field)) return;
  rowsNow().replaceChildren(...rowsOf(rows));
  if (!rows.length)
    rowsNow().append(
      el("li", { className: "muted none", textContent: "No problem matches." }),
    );
  drop.hidden = Boolean(listed);
  mark(0);
}
field.oninput = ask;
field.onfocus = ask;
field.onkeydown = (e) => {
  if (e.key === "Escape")
    return field.value ? ((field.value = ""), ask()) : field.blur();
  if (drop.hidden && !(listed && field.value.trim())) return;
  if (e.key === "ArrowDown") mark(marked + 1);
  else if (e.key === "ArrowUp") mark(marked - 1);
  else if (e.key === "Enter") rowsNow().querySelectorAll("button")[marked]?.click();
  else return;
  e.preventDefault();
};
// Before the field loses the focus, so a press on a row still counts.
drop.onmousedown = (e) => e.preventDefault();
field.onblur = () => (drop.hidden = true);

/* The menu under "3 / 715 · 100–700": another set, what Next does, and the list. */
let nowId = "";
const inMenu = el("ul", { className: "rows" });
const menuHead = el("div", { className: "menuhead" });
const menu = el("div", { className: "drop menu", hidden: true }, menuHead, inMenu);
const place = el("button", { className: "place", ariaExpanded: "false" });
function closeMenu() {
  menu.hidden = true;
  place.ariaExpanded = "false";
}
place.onclick = () => {
  if (!menu.hidden) return closeMenu();
  menu.hidden = false;
  place.ariaExpanded = "true";
  vscode.postMessage({ type: "search", query: null });
};
addEventListener("mousedown", (e) => {
  if (!menu.contains(e.target) && !place.contains(e.target)) closeMenu();
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !menu.hidden) {
    closeMenu();
    place.focus();
  }
});
const pickList = (ariaLabel, values, value, onchange) => {
  const s = el("select", { ariaLabel, onchange });
  for (const v of values)
    s.append(el("option", { value: v, textContent: v, selected: String(v) === value }));
  return s;
};
/** Which problems: ratings, or a LeetCode difficulty. */
function bandOf(nav) {
  const setTo = (more) => vscode.postMessage({ type: "set", ...more });
  let band;
  if (nav.site === "lc") {
    band = el("div", { className: "levels", role: "group", ariaLabel: "Difficulty" });
    for (const level of ["", ...nav.levels]) {
      const on = nav.label === (level || "All difficulties");
      const b = el("button", {
        textContent: level || "All",
        className: on ? "on" : "",
        onclick: () => setTo({ level }),
      });
      b.setAttribute("aria-pressed", String(on));
      band.append(b);
    }
  } else {
    // A set with topics starts with its ratings too: "800–900 · math".
    const [, a = "", b = a] = /^(\d+)(?:–(\d+))?/.exec(nav.label) ?? [];
    const from = pickList("Rating from", nav.levels, a, () => go());
    const to = pickList("Rating to", nav.levels, b || a, () => go());
    const go = () => setTo({ from: from.value, to: to.value });
    band = el("div", { className: "levels" }, "Rating", from, "–", to);
  }
  return band;
}
const randomButton = () =>
  el("button", {
    textContent: "Random",
    title: "Any problem of the set you have not solved",
    onclick: () => {
      closeMenu();
      vscode.postMessage({ type: "step", way: "random" });
    },
  });
function drawMenu(nav) {
  const skip = el("input", {
    type: "checkbox",
    checked: nav.skip,
    onchange: (e) => vscode.postMessage({ type: "skip", on: e.target.checked }),
  });
  menuHead.replaceChildren(
    bandOf(nav),
    el(
      "div",
      { className: "levels" },
      el("label", {}, skip, " Next skips solved ones"),
      randomButton(),
    ),
  );
}

const arrow = (way, side, title, on) =>
  el(
    "button",
    {
      className: "arrow",
      title,
      ariaLabel: title,
      disabled: !on,
      onclick: () => vscode.postMessage({ type: "step", way }),
    },
    chevron(side),
  );
const ready = el("span", {
  className: "muted",
  title:
    "Their statements are here already, so they open at once, also without a Grind tab",
});
const showReady = (n) => (ready.textContent = n ? `next ${n} ready` : "");

function navRow(nav) {
  place.replaceChildren(
    el("b", { textContent: `${nav.at || "–"} / ${nav.of}` }),
    el("span", { className: "muted", textContent: ` · ${nav.label} ` }),
    chevron("down"),
  );
  place.title = nav.at ? "The problems of your set" : "This problem is not in your set";
  return [
    arrow("previous", "left", "Previous problem", nav.previous),
    place,
    arrow(
      "next",
      "right",
      nav.skip ? "Next unsolved problem" : "Next problem",
      nav.next,
    ),
  ];
}
function progressRow(nav) {
  showReady(nav.ready);
  const bar = el("span", { className: "bar" }, el("span"));
  bar.firstChild.style.width = `${nav.of ? (nav.solved / nav.of) * 100 : 0}%`;
  return el(
    "div",
    { className: "progress" },
    bar,
    el(
      "span",
      {},
      el("b", { textContent: nav.solved.toLocaleString("en-US") }),
      ` / ${nav.of.toLocaleString("en-US")} solved`,
    ),
    nav.today
      ? el("span", { className: "ok", textContent: `+${nav.today} today` })
      : "",
    ready,
  );
}

/* A race: who is where, beside the statement. */
const raceBox = el("section", { className: "race", ariaLabel: "Scoreboard" });
const minutes = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
function showRace(room) {
  raceBox.hidden = !room;
  if (!room) return;
  if (!room.rows?.length)
    return raceBox.replaceChildren(
      el("p", {
        className: "muted",
        textContent: room.away
          ? "The scoreboard needs an open Grind tab in Chrome."
          : "Reading the scoreboard…",
      }),
    );
  const table = el("table");
  for (const r of room.rows) {
    const tr = el("tr", { className: r.me ? "me" : "" });
    tr.append(
      el("td", { className: "muted", textContent: r.rank }),
      el("td", { className: "who", textContent: r.name, title: r.name }),
      ...r.cells.map(([time, wrong], i) =>
        el("td", {
          className: time !== null ? "ok" : wrong ? "bad" : "muted",
          title: `${String.fromCharCode(65 + i)}: ${time !== null ? `solved at ${minutes(time)}` : wrong ? `${wrong} wrong` : "not solved"}`,
          textContent: time !== null ? `+${wrong || ""}` : wrong ? `−${wrong}` : "·",
        }),
      ),
      el("td", { className: "sum", textContent: r.solved }),
      el("td", { className: "muted", textContent: r.penalty }),
    );
    table.append(tr);
  }
  raceBox.replaceChildren(
    table,
    room.away
      ? el("p", {
          className: "muted",
          textContent: "Not up to date: open a Grind tab in Chrome.",
        })
      : room.over
        ? el("p", { className: "muted", textContent: "The race is over." })
        : "",
  );
}

const LANGUAGES = {
  az: "Azərbaycanca",
  en: "English",
  ru: "Русский",
  tr: "Türkçe",
  uk: "Українська",
};

/** What the loading does, and what to do when it failed. */
function loadRow(load, paired) {
  if (load.busy)
    return el("p", { className: "muted", role: "status", textContent: load.text });
  return el(
    "div",
    { className: "failed", role: "alert" },
    el("p", { textContent: load.text }),
    !paired && /^No Grind tab/.test(load.text)
      ? el("p", {
          className: "muted",
          textContent:
            "The first time, press VS Code above a problem there, so that Chrome and VS Code know each other.",
        })
      : "",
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

/** A site's list, whole again: when it arrives, and when the search is emptied. */
function drawListed() {
  const { rows, now, cut } = listed;
  listRows.replaceChildren(...rowsOf(rows, now));
  if (cut)
    listRows.append(
      el("li", {
        className: "muted none",
        textContent: "There are more. Search, or choose fewer above.",
      }),
    );
}
function showSite(data) {
  const { site, nav, busy, error, load, fontSize, back } = data;
  const before = listed;
  const name = SITES[site];
  document.body.style.fontSize = `${fontSize}px`;
  closeMenu();
  drop.hidden = true;
  if (before?.site !== site) field.value = "";
  listed = data;
  last = "";
  const typing = document.activeElement === field;
  const wait = `Getting the problems of ${name}… The first time this can take half a minute.`;
  drawListed();
  app.replaceChildren(
    el(
      "header",
      {},
      siteRow(site, back),
      nav
        ? el(
            "div",
            { className: "top" },
            bandOf(nav),
            randomButton(),
            el("div", { className: "search" }, field),
          )
        : "",
      nav ? progressRow(nav) : "",
    ),
    load ? loadRow(load, data.paired) : "",
    error ? loadRow({ text: error }, true) : "",
    busy && !nav
      ? el("p", { className: "muted", role: "status", textContent: wait })
      : "",
    nav ? listRows : "",
  );
  if (typing) field.focus();
  if (field.value.trim()) ask();
  // To where you left off, but only when the list is a new one.
  else if (before?.site !== site || before.nav?.label !== nav?.label) {
    const row = listRows.querySelector(".now");
    if (row && row.closest("li").previousElementSibling)
      row.scrollIntoView({ block: "center" });
    else scrollTo(0, 0);
  }
}

function showHome() {
  listed = null;
  app.replaceChildren(
    siteRow(),
    el("p", {
      className: "muted",
      textContent:
        "Choose a site to see its problems. Contests and rooms open from jcbnesh.com/grind, with the VS Code button there.",
    }),
  );
}

let last = "";
function show(data) {
  if (listed) field.value = "";
  listed = null;
  const { title, problem, problems, statement, ends, nav, load, fontSize } = data;
  nowId = problem.id;
  document.body.style.fontSize = `${fontSize}px`;
  until = ends;
  tick();
  const siteId = problem.site ?? "cf";
  const site = SITES[siteId];
  const oneRound = problems.every(
    (p) => p.contestId && p.contestId === problems[0].contestId,
  );
  const tabs = el("nav", { className: "tabs", ariaLabel: "Problems" });
  for (const p of problems) {
    const b = el("button", {
      textContent: p.site ? p.number : oneRound ? p.index : p.id,
      title: p.name,
      className: p.solved ? "solved" : "",
      onclick: () => vscode.postMessage({ open: p.id }),
    });
    if (p.solved) b.append(el("span", { className: "tick", textContent: " ✓" }));
    if (p.id === problem.id) b.setAttribute("aria-current", "true");
    tabs.append(b);
  }
  const facts = [
    [statement?.difficulty, "Difficulty"],
    [statement?.timeLimit, "Time limit"],
    [statement?.memoryLimit, "Memory limit"],
    [statement?.files, "Files"],
  ].filter(([v]) => v);
  const tongues = data.languages.filter((l) => l in LANGUAGES);
  const tongue = el("select", {
    ariaLabel: "Language of the statement",
    title: "Language of the statement",
    disabled: Boolean(load?.busy),
    onchange: (e) => vscode.postMessage({ type: "language", value: e.target.value }),
  });
  for (const l of tongues)
    tongue.append(
      el("option", {
        value: l,
        textContent: LANGUAGES[l],
        selected: l === statement?.language,
      }),
    );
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
  const tools = el(
    "span",
    { className: "tools" },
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
  );
  if (nav) drawMenu(nav);
  else closeMenu();
  showRace(data.room);
  app.replaceChildren(
    el(
      "header",
      {},
      data.sites ? siteRow(problems.length > 1 ? "" : siteId) : "",
      el(
        "div",
        { className: "top" },
        ...(nav
          ? [el("span", { className: "trio" }, ...navRow(nav))]
          : [el("span", { className: "title", textContent: title })]),
        nav ? el("div", { className: "search" }, field) : "",
        tools,
        nav ? menu : "",
        nav ? drop : "",
      ),
      nav ? progressRow(nav) : "",
      problems.length > 1 ? tabs : "",
    ),
    data.room ? raceBox : "",
    load ? loadRow(load, data.paired) : "",
    el(
      "h1",
      {},
      `${problem.number ?? (nav ? problem.id : problem.index)}. ${problem.name}`,
      problem.solved
        ? el("span", { className: "tick", textContent: " ✓", title: "Solved" })
        : "",
    ),
    el(
      "p",
      { className: "facts" },
      ...facts.map(([v, title]) =>
        el("span", { className: "chip", textContent: v, title }),
      ),
      tongues.length > 1 ? tongue : "",
      el("button", {
        className: "link",
        textContent: `Open on ${site} ↗`,
        onclick: () => vscode.postMessage({ link: true }),
      }),
    ),
    body,
  );
  if (typing) field.focus();
  if (last !== title + problem.id) scrollTo(0, 0);
  last = title + problem.id;
}

showHome();
addEventListener("message", ({ data }) => {
  if (data.type === "found") showFound(data);
  else if (data.type === "ready") showReady(data.ready);
  else if (data.type === "race") showRace(data.room);
  else if (data.type === "site") showSite(data);
  else if (data.type === "home") showHome();
  else {
    show(data);
    // The menu stays open while a set is chosen, and shows the new one.
    if (!menu.hidden) vscode.postMessage({ type: "search", query: null });
  }
});
vscode.postMessage({ type: "ready" });
