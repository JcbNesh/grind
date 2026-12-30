/* Run, submit, and what came out. */
const vscode = acquireVsCodeApi();
const app = document.getElementById("app");
const send = (type, more = {}) => vscode.postMessage({ type, ...more });

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined));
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

const LABEL = {
  ok: ["ok", "✓ Passed"],
  wrong: ["bad", "✗ Wrong answer"],
  error: ["bad", "✗ Runtime error"],
  compile: ["bad", "✗ Compilation error"],
  time: ["bad", "✗ Too slow"],
  output: ["bad", "✗ Too much output"],
  ran: ["muted", "Finished"],
};

const box = (label, text) =>
  el(
    "div",
    {},
    el("p", { className: "cap muted", textContent: label }),
    el("pre", { textContent: text || " " }),
  );

/** Which tests you opened or closed yourself, and the test you are typing. */
let opened = new Map();
let draft = { input: "", output: "", open: false };
let id = "";

function caseRow(t, i, r) {
  const failed = r && r.status !== "ok" && r.status !== "ran";
  const row = el("details", {
    className: `case ${r ? LABEL[r.status][0] : ""}`,
    open: opened.get(i) ?? Boolean(failed || (t.mine !== undefined && r)),
  });
  const summary = el("summary", {}, t.label);
  if (r)
    summary.append(
      el("span", { className: LABEL[r.status][0], textContent: LABEL[r.status][1] }),
      r.status === "compile" || r.ms === null
        ? ""
        : el("span", { className: "muted", textContent: `${r.ms} ms` }),
    );
  summary.onclick = () => opened.set(i, !row.open);
  row.append(summary);
  const cols = el("div", { className: "cols" }, box("Input", t.input));
  const want = t.output ?? r?.expected ?? null;
  if (want !== null) cols.append(box("Expected", want));
  if (r && r.status !== "compile") cols.append(box("Your output", r.stdout));
  if (r?.printed) cols.append(box("Printed", r.printed));
  row.append(cols);
  if (r && (r.stderr || r.error))
    row.append(
      el("p", { className: "cap bad", textContent: "Error" }),
      el("pre", { textContent: [r.stderr, r.error].filter(Boolean).join("\n") }),
    );
  if (t.mine !== undefined)
    row.append(
      el("button", {
        className: "link",
        textContent: "Remove this test",
        onclick: () => send("remove", { index: t.mine }),
      }),
    );
  return row;
}

function show(s) {
  document.body.style.fontSize = `${s.fontSize}px`;
  // The first line says what went wrong, the others what to do about it.
  const how = (s.error ?? "").split("\n");
  const more = how.slice(1).join("\n").trim() || s.submit?.detail;
  const failed = s.submit?.failed;
  if (s.id !== id) {
    id = s.id;
    opened = new Map();
    draft = { input: "", output: "", open: false };
  }
  // "Pretests passed" is green too, and as good a moment to go on.
  const won = s.submit?.tone === "ok";
  const passed = (s.results ?? []).filter((r) => r.status === "ok").length;
  const lc = s.site === "lc";
  const counted = lc ? s.tests.length : s.tests.filter((t) => t.output !== null).length;
  const status = el("span", { className: "status", role: "status" });
  if (s.submit)
    status.append(
      el("span", {
        className: s.submit.tone === "info" ? "" : s.submit.tone,
        textContent: s.submit.text,
      }),
    );
  else if (s.running)
    status.append(
      lc
        ? "Running on LeetCode…"
        : s.lang.built && !s.results.length
          ? `Compiling ${s.lang.name}…`
          : `Running ${Math.min(s.results.length + 1, s.tests.length)} of ${s.tests.length}…`,
    );
  else if (s.error)
    status.append(el("span", { className: "bad", textContent: how[0] }));
  else if (s.results?.some((r) => r.status === "compile"))
    status.append(el("span", { className: "bad", textContent: "Compilation error" }));
  else if (s.results?.length)
    status.append(
      el("span", {
        className: passed === counted ? "ok" : "bad",
        textContent: `${passed} of ${counted} passed`,
      }),
    );
  else
    status.append(
      el("span", { className: "muted", textContent: s.name }),
      s.solved
        ? el("span", { className: "tick", textContent: " ✓", title: "Solved" })
        : "",
    );

  const lang = el("select", {
    id: "lang",
    ariaLabel: "Language",
    title: "Language of this problem. Another one gets a file of its own.",
    onchange: (e) => send("lang", { value: e.target.value }),
  });
  for (const [value, text] of s.choices)
    lang.append(
      el("option", { value, textContent: text, selected: value === s.choice }),
    );
  const font = (by, textContent, title) =>
    el("button", {
      textContent,
      title,
      ariaLabel: title,
      onclick: () => send("font", { by }),
    });

  const input = el("textarea", {
    id: "in",
    value: draft.input,
    spellcheck: false,
    oninput: (e) => (draft.input = e.target.value),
  });
  const output = el("textarea", {
    id: "out",
    value: draft.output,
    spellcheck: false,
    oninput: (e) => (draft.output = e.target.value),
  });
  const add = el(
    "details",
    { className: "add", open: draft.open },
    el("summary", { textContent: "Add your own test" }),
    el(
      "div",
      { className: "cols" },
      el(
        "div",
        {},
        el("label", {
          className: "cap muted",
          htmlFor: "in",
          textContent: s.params.length
            ? `Input, one line each: ${s.params.join(", ")}`
            : "Input",
        }),
        input,
      ),
      // LeetCode's judge knows the answer itself.
      lc
        ? null
        : el(
            "div",
            {},
            el("label", {
              className: "cap muted",
              htmlFor: "out",
              textContent: "Expected output (may stay empty)",
            }),
            output,
          ),
    ),
    el("button", {
      textContent: "Add test",
      onclick: () => {
        if (!draft.input.trim()) return input.focus();
        send("add", { input: draft.input, output: draft.output });
        draft = { input: "", output: "", open: false };
      },
    }),
  );
  add.ontoggle = () => (draft.open = add.open);

  // Redrawing must not take the cursor out of the test being typed.
  const at = document.activeElement?.id;
  const range = at
    ? [document.activeElement.selectionStart, document.activeElement.selectionEnd]
    : null;
  app.replaceChildren(
    el(
      "div",
      { className: won ? "actions won" : "actions" },
      el("button", {
        className: "run",
        textContent: !s.running ? "Run tests" : lc ? "Running…" : "Stop",
        title: "Ctrl+Alt+R",
        disabled: s.running ? lc : !s.tests.length,
        onclick: () => send("run"),
      }),
      el("button", {
        className: "submit",
        textContent: s.submit?.busy ? "Submitting…" : "Submit",
        title: "Ctrl+Enter in the code, or Ctrl+Alt+S",
        disabled: Boolean(s.submit?.busy),
        onclick: () => send("submit"),
      }),
      lang,
      status,
      won && s.next
        ? el(
            "button",
            {
              className: "next",
              title: "The next problem",
              onclick: () => send("next"),
            },
            "Next",
            chevron("right"),
          )
        : "",
      font(-1, "A−", "Smaller text"),
      font(1, "A+", "Larger text"),
    ),
    more ? el("pre", { textContent: more }) : "",
    s.note ? el("p", { className: "muted", textContent: s.note }) : "",
    failed
      ? el(
          "div",
          { className: "case" },
          el("p", { className: "cap bad", textContent: "The test that failed" }),
          el(
            "div",
            { className: "cols" },
            box("Input", failed.input),
            box("Expected", failed.expected),
            box("Your output", failed.stdout),
          ),
          el("button", {
            className: "link",
            textContent: "Add it to my tests",
            onclick: () => send("add", { input: failed.input, output: "" }),
          }),
        )
      : "",
    ...s.tests.map((t, i) => caseRow(t, i, s.results?.[i])),
    s.tests.length
      ? ""
      : el("p", {
          className: "muted",
          textContent: s.loaded
            ? "This problem has no example tests. Add your own below."
            : (s.load?.text ?? "The tests are not here yet."),
        }),
    s.tests.length || s.loaded || s.load?.busy
      ? ""
      : el("button", {
          textContent: "Load them again",
          onclick: () => send("reload"),
        }),
    add,
  );
  if (at) {
    const again = document.getElementById(at);
    again?.focus();
    if (range?.[0] !== undefined) again?.setSelectionRange(...range);
  }
}

app.replaceChildren(
  el("p", {
    className: "muted",
    textContent: "Tests show up here once a problem is open.",
  }),
);
addEventListener("message", (e) => show(e.data));
send("ready");
