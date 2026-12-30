// ==UserScript==
// @name         Grind helper (jcbnesh.com)
// @namespace    https://jcbnesh.com/grind
// @version      2.11.0
// @description  Lets jcbnesh.com/grind read Codeforces, LeetCode and Eolymp problems, run and submit your code, from your own logged-in browser. Your login never leaves this browser.
// @author       jcbnesh
// @match        https://jcbnesh.com/grind*
// @match        http://localhost:3000/grind*
// @match        https://codeforces.com/*
// @match        https://leetcode.com/*
// @match        https://eolymp.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_openInTab
// @grant        GM_cookie
// @grant        unsafeWindow
// @connect      codeforces.com
// @connect      leetcode.com
// @connect      eolymp.com
// @connect      api.eolymp.com
// @connect      eolympusercontent.com
// @connect      127.0.0.1
// @run-at       document-start
// ==/UserScript==

/*
 * Why this exists: codeforces.com answers servers with a "prove you're human"
 * page, so jcbnesh.com's server cannot read statements or submit. This script
 * runs inside YOUR Chrome, where you are logged in and have passed that check.
 *
 * Two halves, one file:
 *   - on the Grind page it answers the page's requests (statement, submit,
 *     recent verdicts, contest registrations, your contest submissions), talking through same-origin window.postMessage;
 *   - on codeforces.com it fills in the real submit form, in a background tab,
 *     when the Grind page asks for a submission. The form carries Cloudflare's
 *     verification widget, which checks your real browser by itself in a few
 *     seconds. The script does not touch that widget: it waits until
 *     Cloudflare has issued its token to the form, and only then presses
 *     Submit for you. If the widget wants a click from you, the tab is left
 *     open for you to finish.
 *
 * The Grind extension for VS Code uses the same two halves. It listens on this
 * computer only (127.0.0.1) while something is being handed over, and every
 * request carries a one-time code that VS Code and this browser agreed on.
 *
 * Eolymp takes submissions through its own API, signed with the login your browser
 * already has on eolymp.com. The script reads that login only when you submit or when
 * the page asks who you are, sends it to api.eolymp.com alone, and never stores it.
 *
 * Your Codeforces cookies are used by the browser as usual and are never read,
 * stored or sent anywhere else. Stored (in Tampermonkey's own storage, on this
 * computer): the one pending submission, deleted once it is sent, and the code
 * of your last 100 submissions, so the Grind page can show it to you again.
 */
(function () {
  "use strict";
  const VERSION = "2.11.0";
  const CF = "https://codeforces.com";
  const PENDING = "grind-pending-submit";
  const CODES = "grind-own-codes";
  const VERDICT = "grind-vscode-verdict";
  const WORK_PORT = 41881;
  const WORK_KEY = "grind-vscode-key";
  let clock = null; // see startClock

  /** Tells every open Grind page about a verdict on something VS Code sent. */
  function announce(site, id, ok) {
    GM_setValue(VERDICT, { site: site, id: id, ok: ok, at: Date.now() });
  }

  /** Your code by submission number: Codeforces guards the page that shows it. */
  function keepCode(sid, code) {
    const all = GM_getValue(CODES, {});
    all[sid] = code;
    // Numbers as keys stay sorted, so the oldest submissions go first.
    Object.keys(all).slice(0, -100).forEach(function (old) { delete all[old]; });
    GM_setValue(CODES, all);
  }

  function parse(html) {
    return new DOMParser().parseFromString(html, "text/html");
  }

  // Codeforces' language list changes over time, so options are matched by
  // their visible name, newest suitable first. An unknown language returns
  // nothing (the submission stops) rather than guessing a wrong compiler.
  function pickLanguage(options, lang) {
    function pick(re) { return options.find(function (o) { return re.test(o.text); }); }
    function newest(re) {
      const found = options.filter(function (o) { return re.test(o.text); });
      found.sort(function (a, b) {
        const va = (a.text.match(/(\d+)(?:\.(\d+))?/) || []).slice(1).map(Number);
        const vb = (b.text.match(/(\d+)(?:\.(\d+))?/) || []).slice(1).map(Number);
        return (vb[0] || 0) - (va[0] || 0) || (vb[1] || 0) - (va[1] || 0);
      });
      return found[0];
    }
    if (lang === "python") return pick(/^Python 3/) || pick(/Python 3/);
    if (lang === "pypy" || !lang) return pick(/PyPy 3.*64/) || pick(/PyPy 3/) || pick(/^Python 3/);
    if (lang === "cpp") return pick(/G\+\+23/) || pick(/G\+\+20/) || pick(/G\+\+17/) || pick(/C\+\+/);
    if (lang === "kotlin") return newest(/^Kotlin\b/);
    return undefined;
  }

  const LC = "https://leetcode.com";
  const LC_CSRF = "grind-lc-csrf";
  const EO = "https://eolymp.com";
  const EO_API = "https://api.eolymp.com/spaces/00000000-0000-0000-0000-000000000000";
  const EO_LOGIN = "grind-eo-login";
  const EO_ASK = "grind-eo-ask";
  const EO_SIGN_IN = "Log in to eolymp.com in this browser first, then try again.";
  let eoToken = ""; // in this page's memory only

  /* ===================== on leetcode.com ===================== */

  // LeetCode wants its csrftoken cookie echoed in a header on every run and
  // submit. Only a leetcode.com page can read that cookie, so this half keeps
  // a copy in Tampermonkey's storage each time you open leetcode.com. When the
  // Grind page opens leetcode.com just for this (?grind-csrf=1), the window
  // closes itself again.
  if (location.hostname === "leetcode.com") {
    const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    if (m) GM_setValue(LC_CSRF, m[1]);
    if (/[?&]grind-csrf=1/.test(location.search)) {
      setTimeout(function () { window.close(); }, m ? 300 : 3000);
    }
    // No Grind tab is open, so VS Code opened this small window to submit once.
    const link = /^#grind-submit=([a-f0-9]{8})$/.exec(location.hash);
    if (link) submitForVsCode("Grind submit " + link[1], "LeetCode");
    return;
  }

  /** The page itself is of no use here; it is the lightest one the site has. */
  async function submitForVsCode(title, site) {
    function show(text) {
      document.title = title; // VS Code finds the window by it
      if (!document.body) return;
      document.body.style.cssText = "margin:24px;font:15px system-ui;color:#e9e9ed;background:#161826";
      document.body.textContent = text;
    }
    show("");
    document.addEventListener("DOMContentLoaded", function () { show("Submitting to " + site + "…"); });
    try {
      for (const started = Date.now(); Date.now() - started < 20000; await sleep(400)) {
        if (await askForWork(GM_getValue(WORK_KEY, ""))) break;
      }
    } catch (e) {} // VS Code is gone
    window.close();
  }

  /* ===================== on eolymp.com ===================== */

  // Only for browsers whose Tampermonkey cannot read cookies itself: the Grind page
  // opened this tab in the background to learn the login ("#grind-login=<code>"). It
  // is handed over once, and the Grind page deletes it as soon as it has it.
  if (location.hostname === "eolymp.com") {
    // As on leetcode.com: a small window VS Code opened to submit once.
    const link = /^#grind-submit=([a-f0-9]{8})$/.exec(location.hash);
    if (link) {
      eoToken = cookieValue("access_token");
      submitForVsCode("Grind submit " + link[1], "Eolymp");
      return;
    }
    const ask = /^#grind-login=([a-z0-9]{8,40})$/.exec(location.hash);
    if (!ask) return;
    const old = GM_getValue(EO_ASK, null);
    (async function () {
      // An expired login is renewed by Eolymp's own page, a moment after it loads.
      for (const started = Date.now(); Date.now() - started < 12000; await sleep(300)) {
        const token = cookieValue("access_token");
        if (!token && !cookieValue("refresh_token")) break;
        if (token && !(old && old.stale === fingerprint(token))) {
          GM_setValue(EO_LOGIN, { ask: ask[1], token: token, at: Date.now() });
          return;
        }
      }
      GM_setValue(EO_LOGIN, { ask: ask[1], token: "", at: Date.now() });
    })();
    return;
  }

  function cookieValue(name) {
    const m = document.cookie.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
    return m ? decodeURIComponent(m[1]) : "";
  }
  /** Enough to tell two logins apart, and useless for anything else. */
  function fingerprint(token) {
    let h = 0;
    for (let i = 0; i < token.length; i++) h = (h * 31 + token.charCodeAt(i)) | 0;
    return token.length + ":" + h;
  }

  /* ===================== on codeforces.com ===================== */

  // VS Code opened this page to submit: "#grind-vscode=<port>.<one-time code>".
  // The code to submit is fetched from there, then all goes as from the site.
  if (location.hostname === "codeforces.com") {
    const page = /^\/contest\/\d+\/submission\/(\d+)/.exec(location.pathname);
    if (page) keepShownCode(Number(page[1]));
    const link = /^#grind-vscode=(\d{4,5})\.([a-f0-9]{32})$/.exec(location.hash);
    if (!link) return onCodeforces(GM_getValue(PENDING, null));
    history.replaceState(null, "", location.pathname + location.search);
    const vscode = { port: Number(link[1]), token: link[2] };
    sessionStorage.setItem("grind-vscode", vscode.token); // marks this window, through reloads
    toVsCode(vscode.port, vscode.token, "/job", {}).then(function (p) {
      if (!validProblem(p) || typeof p.code !== "string" || !p.code.trim()) return;
      const job = {
        token: vscode.token, stage: "fill", at: Date.now(), compact: true, vscode: vscode, title: String(p.title || ""),
        contestId: p.contestId, index: p.index, code: p.code, lang: p.lang,
      };
      GM_setValue(PENDING, job);
      onCodeforces(job);
    }, function () {}); // VS Code is gone: this is an ordinary page again
    return;
  }

  // You opened one of your own submissions: keep its code for the Grind page,
  // which often cannot read it itself, because Codeforces guards this page.
  function keepShownCode(sid) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", read);
    else read();
    async function read() {
      const me = loggedInAs(document);
      if (!me || !document.querySelector('.datatable a[href="/profile/' + me + '"]')) return;
      try {
        // Fetched again, because the page's own colouring takes the line ends out.
        const html = await (await fetch(location.pathname, { credentials: "same-origin" })).text();
        const el = parse(html).querySelector("#program-source-text");
        if (el) keepCode(sid, el.textContent);
      } catch (e) {}
    }
  }

  function onCodeforces(job) {
    if (!job || Date.now() - job.at > 300000) return; // nothing for us, or stale
    // Other Codeforces tabs keep out of what VS Code opened its own window for.
    if (job.vscode && sessionStorage.getItem("grind-vscode") !== job.token) return;

    function save(changes) {
      const now = GM_getValue(PENDING, null);
      if (!now || now.token !== job.token) return false;
      Object.assign(now, changes);
      GM_setValue(PENDING, now);
      Object.assign(job, changes);
      return true;
    }
    function finish(result) {
      if (result.ok) {
        const row = submissionRows(document).find(function (s) { return s.index === job.index; });
        if (row) keepCode(row.sid, job.code);
      }
      save({ stage: "done", result: result });
      if (!job.vscode) return;
      if (result.ok) return watchVerdict();
      GM_deleteValue(PENDING);
      if (result.keepTab) document.documentElement.style.zoom = "";
      tell({ stage: "error", error: result.error, keep: Boolean(result.keepTab) });
    }
    function tell(news) {
      return toVsCode(job.vscode.port, job.vscode.token, "/status", news).catch(function () {});
    }
    /**
     * For VS Code: Codeforces has just shown "My submissions", so the verdict is
     * read right here, sooner than the public API has it. After a minute the window
     * goes and VS Code asks that API instead.
     */
    async function watchVerdict() {
      GM_deleteValue(PENDING);
      await tell({ stage: "sent", language: job.language });
      let doc = document;
      let mine = null;
      for (const started = Date.now(); Date.now() - started < 60000; ) {
        mine = submissionRows(doc).find(function (s) { return s.index === job.index; }) || mine;
        if (mine) {
          await tell({ stage: "verdict", verdict: mine.verdict, test: mine.test, pretests: mine.pretests });
          if (mine.verdict !== "TESTING") return announce("cf", job.contestId + job.index, mine.verdict === "OK");
        }
        await sleep(Date.now() - started < 20000 ? 1000 : 2000);
        try {
          doc = parse(await (await fetch("/contest/" + job.contestId + "/my", { credentials: "same-origin" })).text());
        } catch (e) {}
      }
      await tell({ stage: "leave", sid: mine ? mine.sid : 0, handle: loggedInAs(document) });
    }
    function whenReady(fn) {
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
      else fn();
    }
    /** Resolves with fn()'s value once it is truthy; rejects after ms. */
    function waitFor(fn, ms) {
      return new Promise(function (resolve, reject) {
        const started = Date.now();
        (function poll() {
          let v = null;
          try { v = fn(); } catch (e) {}
          if (v) return resolve(v);
          if (Date.now() - started > ms) return reject(new Error("timeout"));
          setTimeout(poll, 400);
        })();
      });
    }
    function pageErrors() {
      return Array.from(document.querySelectorAll("span.error, .error"))
        .map(function (el) { return el.textContent.trim(); })
        .filter(Boolean);
    }
    /**
     * Cloudflare's widget writes its token into a hidden field when it passes.
     * Codeforces' exact field name is not documented, so any hidden field whose
     * name looks like a Turnstile/captcha token counts.
     */
    function turnstileToken() {
      const fields = document.querySelectorAll("input[type='hidden'], textarea");
      for (let i = 0; i < fields.length; i++) {
        const f = fields[i];
        if (/turnstile|captcha|cf-chl|challenge/i.test(f.name || "") && f.value && f.value.length > 20) return f.value;
      }
      return null;
    }
    function turnstileWidget() {
      return document.querySelector(
        ".cf-turnstile, [data-sitekey], iframe[src*='challenges.cloudflare.com'], input[name*='turnstile']",
      );
    }

    whenReady(function () {
      // Cloudflare's full-page check: it reloads into the real page when done,
      // and this script runs again there.
      if (/^\s*Just a moment/i.test(document.title)) return;
      // VS Code finds the window it opened by this one-time title.
      if (job.vscode && job.title) document.title = job.title;

      // Our Submit was pressed; this is what Codeforces sent back.
      if (job.stage === "sent") {
        if (/\/my\b|\/status/.test(location.pathname)) return finish({ ok: true, language: job.language });
        if (/\/enter/.test(location.pathname)) return finish({ ok: false, error: "Log in to Codeforces in this browser first." });
        const errors = pageErrors();
        if (errors.length) return finish({ ok: false, keepTab: true, error: "Codeforces says: " + errors.join(" ") });
        return;
      }

      if (job.stage !== "fill") return;
      if (/\/enter/.test(location.pathname)) return finish({ ok: false, keepTab: Boolean(job.vscode), error: "Log in to Codeforces in this browser first." });
      if (location.pathname.indexOf("/contest/" + job.contestId + "/submit") !== 0) {
        // Codeforces sends you elsewhere when you may not submit here.
        if (job.vscode) finish({
          ok: false, keepTab: true,
          error: loggedInAs(document)
            ? "Codeforces did not open the submit form of this problem."
            : "Log in to Codeforces in this browser first, then submit again.",
        });
        return;
      }

      waitFor(function () {
        const form = document.querySelector("form.submit-form") || document.querySelector("form[action*='submit']");
        const lang = document.querySelector("select[name='programTypeId']");
        const source = document.querySelector("textarea[name='source']");
        return form && lang && source ? { form: form, lang: lang, source: source } : null;
      }, 20000)
        .then(function (el) {
          // 1. Language and problem.
          const options = Array.from(el.lang.options).map(function (o) { return { id: o.value, text: (o.textContent || "").trim() }; });
          const chosen = pickLanguage(options, job.lang);
          if (!chosen) return finish({ ok: false, keepTab: true, error: "No matching compiler (" + (job.lang || "?") + ") on the Codeforces submit form." });
          el.lang.value = chosen.id;
          el.lang.dispatchEvent(new Event("change", { bubbles: true }));
          const indexSelect = document.querySelector("select[name='submittedProblemIndex']");
          if (indexSelect) {
            indexSelect.value = job.index;
            indexSelect.dispatchEvent(new Event("change", { bubbles: true }));
          }

          // 2. The code. Codeforces may cover the textarea with an Ace editor
          // and copy the editor into it on submit, so fill both.
          el.source.value = job.code;
          el.source.dispatchEvent(new Event("input", { bubbles: true }));
          el.source.dispatchEvent(new Event("change", { bubbles: true }));
          try {
            const ace = unsafeWindow.ace;
            if (ace) document.querySelectorAll(".ace_editor").forEach(function (ed) { ace.edit(ed).setValue(job.code, 1); });
          } catch (e) {}
          save({ stage: "filled", language: chosen.text, note: "checking" });

          // 3. Bring the widget into view — it only starts checking once it is
          // on screen, exactly like scrolling down to it by hand — then wait
          // for Cloudflare's own verdict in the form, and submit.
          // In compact mode (the small corner window) the whole page is zoomed
          // out so the widget fits; if the widget hasn't passed after 15s at
          // that size, the zoom goes back to normal as a safety net.
          const widget = turnstileWidget();
          const target = widget || document.getElementById("singlePageSubmitButton") || el.form;
          function reveal() {
            try { target.scrollIntoView({ block: "center" }); } catch (e) {}
          }
          if (job.compact) document.documentElement.style.zoom = "0.5";
          reveal();
          let unzoom = null;
          if (job.compact && widget) {
            unzoom = setTimeout(function () {
              if (turnstileToken()) return;
              document.documentElement.style.zoom = "";
              reveal();
            }, 15000);
          }
          const wait = widget ? waitFor(turnstileToken, 90000) : Promise.resolve(true);
          wait.then(function () { if (unzoom) clearTimeout(unzoom); }, function () {});
          return wait.then(
            function () {
              const button =
                document.getElementById("singlePageSubmitButton") ||
                el.form.querySelector("input[type='submit'], button[type='submit'], input.submit");
              save({ stage: "sent", note: "submitted" });
              setTimeout(function () {
                if (button) button.click();
                else el.form.submit();
              }, 300);
              // If Codeforces stops the form in the page (no new page load), report it.
              setTimeout(function () {
                if (job.stage !== "sent") return;
                const errors = pageErrors();
                finish({
                  ok: false,
                  keepTab: true,
                  error: errors.length
                    ? "Codeforces says: " + errors.join(" ")
                    : "Codeforces did not react to Submit. The Codeforces tab is left open.",
                });
              }, 15000);
            },
            function () {
              finish({
                ok: false,
                keepTab: true,
                error: "Cloudflare's check on the submit form did not finish. Switch to the Codeforces tab: complete it and press Submit there.",
              });
            },
          );
        })
        .catch(function () {
          finish({ ok: false, keepTab: true, error: "The Codeforces submit form did not load (are you logged in?)." });
        });
    });
    return;
  }

  /* ===================== talking to VS Code ===================== */

  /** One request to the Grind extension on this computer. */
  function toVsCode(port, token, path, body, timeout) {
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: "POST",
        url: "http://127.0.0.1:" + port + path,
        headers: { "Content-Type": "application/json", "X-Grind": token },
        data: JSON.stringify(body),
        timeout: timeout || 15000,
        onload: function (r) {
          let json = null;
          try { json = JSON.parse(r.responseText || "null"); } catch (e) {}
          if (r.status === 200 && json) return resolve(json);
          reject(new Error((json && json.error) || "VS Code answered " + r.status + "."));
        },
        onerror: function () { reject(new Error("VS Code did not answer.")); },
        ontimeout: function () { reject(new Error("VS Code did not answer in time.")); },
      });
    });
  }

  const VSCODE_PORTS = [41871, 41872, 41873, 41874, 41875];
  const vscodePort = {};

  // Hands problems from the Grind page to VS Code. The first request waits for
  // VS Code to start and open its door; it may be asking you for a folder.
  async function vscode(p) {
    if (!/^[a-f0-9]{32}$/.test(p.token || "") || !/^\/(wait|open|problem|done)$/.test(p.path || "")) throw new Error("Bad request.");
    for (const started = Date.now(); !vscodePort[p.token]; ) {
      if (Date.now() - started > 80000) throw new Error("VS Code did not answer.");
      // Other programs listen on this computer too: the problems go only to the
      // one that says it is Grind and knows the code.
      await Promise.all(VSCODE_PORTS.map(function (port) {
        return toVsCode(port, p.token, "/hello", {}).then(
          function (data) { if (data.grind === true) vscodePort[p.token] = port; },
          function () {},
        );
      }));
      if (!vscodePort[p.token]) await sleep(700);
    }
    const answer = await toVsCode(vscodePort[p.token], p.token, p.path, p.body || {});
    // The key stays in Tampermonkey; the page has no use for it.
    if (/^[a-f0-9]{32}$/.test(answer.key || "")) {
      if (GM_getValue(WORK_KEY, "") !== answer.key) GM_setValue(WORK_KEY, answer.key);
      lookForWork();
    }
    return { ok: true };
  }

  /* LeetCode from VS Code: a VS Code window with a LeetCode problem in it answers
   * on this port. One Grind tab asks it for work every second, in the background,
   * and runs or submits the code just as the buttons on the page do.
   *
   * Never keep a request waiting here. Tampermonkey sends one at a time for all
   * tabs together, so everything else the helper does would wait with it. */
  const LEAD = "grind-vscode-tab";
  const ME = Math.random().toString(36).slice(2);
  let asking = false;
  let restUntil = 0;

  let heard = (GM_getValue(VERDICT, null) || { at: 0 }).at;

  /** Is this version older than mine? Before 2.10.1 a tab did not say. */
  function isOlder(v) {
    const a = String(v || "0").split("."), b = VERSION.split(".");
    for (let i = 0; i < 3; i++) if (Number(a[i] || 0) !== Number(b[i])) return Number(a[i] || 0) < Number(b[i]);
    return false;
  }

  /**
   * The page of this tab can prepare statements, and has said so. Chrome brings old
   * tabs back from its cache, with a page from before it learned that.
   */
  let canLoad = false;
  /** Able to load comes first; of two alike, the one with the newer helper. */
  function betterThan(lead) {
    return canLoad === Boolean(lead.load) ? isOlder(lead.v) : canLoad;
  }

  function lookForWork() {
    const verdict = GM_getValue(VERDICT, null);
    if (verdict && verdict.at !== heard) {
      heard = verdict.at;
      reply({ type: "verdict", site: verdict.site, id: verdict.id, ok: verdict.ok });
    }
    const key = GM_getValue(WORK_KEY, "");
    if (!key) return; // VS Code was never used from here
    const now = Date.now();
    const lead = GM_getValue(LEAD, null);
    // Another tab does it, unless this one is better at it. The other gives way as
    // soon as it sees a new name here.
    if (lead && lead.id !== ME && now - lead.at < 12000 && !betterThan(lead)) return;
    if (!lead || lead.id !== ME || now - lead.at > 4000 || Boolean(lead.load) !== canLoad) GM_setValue(LEAD, { id: ME, at: now, v: VERSION, load: canLoad });
    if (asking || now < restUntil) return;
    asking = true;
    askForWork(key)
      .catch(function () { restUntil = Date.now() + 4000; }) // VS Code is not open
      .then(function () { asking = false; });
  }

  /** VS Code wants a problem, or a room's scoreboard. The Grind page has those, so it does. */
  const wanted = new Map();
  async function fromPage(job) {
    // It says so a moment after it was opened.
    for (let i = 0; i < 10 && !canLoad; i++) await sleep(400);
    if (!canLoad) throw new Error("Your Grind tab shows an old copy of the page. Reload it (F5), then try again.");
    return new Promise(function (resolve, reject) {
      const id = Math.random().toString(36).slice(2);
      const late = setTimeout(function () { wanted.delete(id); reject(new Error("The Grind tab did not answer. Reload it, then try again.")); }, 60000);
      wanted.set(id, function (m) {
        clearTimeout(late);
        wanted.delete(id);
        if (m.ok) resolve(m.data); else reject(new Error(String(m.error || "The problem did not come.")));
      });
      reply({ type: "load", reqId: id, job: { type: job.type, site: job.site, problem: job.problem, live: job.live, language: job.language, code: job.code } });
    });
  }

  /** Does what there is to do; says how much it was. */
  async function askForWork(key) {
    for (let done = 0; ; done++) {
      const job = await toVsCode(WORK_PORT, key, "/job", {}, 4000);
      if (!job.id) return done;
      await toVsCode(WORK_PORT, key, "/got", { id: job.id, turn: job.turn });
      let result;
      try {
        const work = { lcRun: lcRun, lcSubmit: lcSubmit, eoSubmit: eoJudge, load: fromPage, room: fromPage }[job.type];
        if (!work) throw new Error("Unknown work.");
        result = { id: job.id, ok: true, data: await work(job) };
        if (job.type === "eoSubmit") announce("eo", "eo" + job.problem, result.data.verdict === "ACCEPTED");
        if (job.type === "lcSubmit") announce("lc", job.slug, result.data.status_msg === "Accepted");
      } catch (e) {
        const text = String((e && e.message) || e);
        result = { id: job.id, ok: false, error: text === "NO_CSRF" ? "Open leetcode.com once in Chrome while logged in, then try again." : text };
      }
      await toVsCode(WORK_PORT, key, "/result", result);
    }
  }

  /**
   * Chrome lets the timers of a tab in the background run once a minute; those of
   * a worker keep their time.
   */
  function startClock(everySecond) {
    try {
      const code = "setInterval(function(){postMessage(0)},1000);onmessage=function(e){setTimeout(function(){postMessage(e.data.id)},e.data.ms)}";
      const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      const sleepers = new Map();
      let last = 0;
      worker.onmessage = function (e) {
        if (!e.data) return everySecond();
        const wake = sleepers.get(e.data);
        sleepers.delete(e.data);
        if (wake) wake();
      };
      worker.onerror = function () { clock = null; setInterval(everySecond, 1000); };
      clock = {
        sleep: function (ms) {
          return new Promise(function (r) { last += 1; sleepers.set(last, r); worker.postMessage({ id: last, ms: ms }); });
        },
      };
    } catch (e) {
      setInterval(everySecond, 1000);
    }
  }

  /* ===================== on the Grind page ===================== */

  function reply(msg) {
    window.postMessage(Object.assign({ source: "grind-helper" }, msg), window.location.origin);
  }

  function request(method, url) {
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: method,
        url: url,
        timeout: 20000,
        onload: function (r) { resolve({ status: r.status, url: r.finalUrl || url, text: r.responseText || "" }); },
        onerror: function () { reject(new Error("Codeforces did not answer.")); },
        ontimeout: function () { reject(new Error("Codeforces took too long to answer.")); },
      });
    });
  }

  function isCheckPage(r) {
    return /<title>\s*Just a moment/i.test(r.text);
  }

  const CHALLENGE = "Codeforces wants a human check. Open codeforces.com in this browser once, then try again.";

  function validProblem(p) {
    return Number.isInteger(p.contestId) && p.contestId > 0 && /^[A-Z]\d?$/.test(p.index || "");
  }

  // The contest URL first: during a live round it is the only one that exists
  // (the problemset gets the problems later), and it works for old rounds too.
  async function statement(p) {
    if (!validProblem(p)) throw new Error("Bad problem id.");
    let last = null;
    for (const path of ["/contest/", "/problemset/problem/"]) {
      const url = CF + (path === "/contest/" ? "/contest/" + p.contestId + "/problem/" : path + p.contestId + "/") + p.index;
      const r = await request("GET", url);
      last = r;
      const el = parse(r.text).querySelector(".problem-statement");
      if (el) return { html: el.outerHTML };
      if (isCheckPage(r)) break;
    }
    throw new Error(last && isCheckPage(last) ? CHALLENGE : "Statement not found on Codeforces.");
  }

  function loggedInAs(doc) {
    const a = doc.querySelector('.lang-chooser a[href^="/profile/"]');
    return a ? a.textContent.trim() : "";
  }

  // Which upcoming rounds you are registered for, read from codeforces.com/contests
  // as you see it (Codeforces' API has no such call). Read-only: it never registers.
  // ?complete=true: while you take part in a live round, plain /contests
  // redirects to that round's page, which has no contest table.
  async function registered() {
    const r = await request("GET", CF + "/contests?complete=true");
    if (isCheckPage(r)) throw new Error(CHALLENGE);
    const doc = parse(r.text);
    const handle = loggedInAs(doc);
    const ids = [];
    const notOpen = [];
    doc.querySelectorAll("tr[data-contestid]").forEach(function (tr) {
      const id = Number(tr.getAttribute("data-contestid"));
      const text = tr.textContent || "";
      if (/registration completed/i.test(text)) ids.push(id);
      else if (/before registration/i.test(text)) notOpen.push(id);
    });
    return { loggedIn: Boolean(handle), handle: handle, registered: ids, notOpen: notOpen };
  }

  // Your own submissions in one round (codeforces.com/contest/<id>/my), newest
  // first. Works during a live round, when the public API may not show them yet.
  async function my(p) {
    if (!Number.isInteger(p.contestId) || p.contestId <= 0) throw new Error("Bad contest id.");
    const r = await request("GET", CF + "/contest/" + p.contestId + "/my");
    if (isCheckPage(r)) throw new Error(CHALLENGE);
    if (/\/enter/.test(r.url)) throw new Error("Log in to Codeforces in this browser to see your submissions.");
    const doc = parse(r.text);
    return { handle: loggedInAs(doc), submissions: submissionRows(doc) };
  }

  function submissionRows(doc) {
    const rows = [];
    doc.querySelectorAll("tr[data-submission-id]").forEach(function (tr) {
      const link = tr.querySelector('a[href*="/problem/"]');
      const cell = tr.querySelector(".status-verdict-cell");
      if (!link || !cell) return;
      const wrap = cell.querySelector("[submissionverdict]");
      const text = (cell.textContent || "").replace(/\s+/g, " ").trim();
      const test = /test\s+(\d+)/i.exec(text);
      const waiting = cell.getAttribute("waiting") === "true";
      rows.push({
        sid: Number(tr.getAttribute("data-submission-id")),
        index: link.getAttribute("href").split("/").pop(),
        // The column right after the problem's.
        language: ((link.closest("td") && link.closest("td").nextElementSibling) || { textContent: "" }).textContent.trim(),
        verdict: waiting ? "TESTING" : (wrap && wrap.getAttribute("submissionverdict")) || "TESTING",
        test: test ? Number(test[1]) : 0,
        // During a round that is all an OK means; the system tests come later.
        pretests: /pretests passed/i.test(text),
      });
    });
    return rows.sort(function (a, b) { return b.sid - a.sid; });
  }

  // The code you last got accepted on one problem (or, without an accept, last
  // sent), so the Grind editor can show it. Your own submissions only.
  async function cfCode(p) {
    if (!validProblem(p)) throw new Error("Bad problem id.");
    const mine = (await my({ contestId: p.contestId })).submissions.filter(function (s) { return s.index === p.index; });
    const s = mine.find(function (x) { return x.verdict === "OK"; }) || mine[0];
    if (!s) return { found: false };
    let code = GM_getValue(CODES, {})[s.sid];
    if (!code) {
      const r = await request("GET", CF + "/contest/" + p.contestId + "/submission/" + s.sid);
      if (isCheckPage(r)) throw new Error(CHALLENGE);
      const el = parse(r.text).querySelector("#program-source-text");
      if (!el) throw new Error("Codeforces did not show the code.");
      code = el.textContent;
      keepCode(s.sid, code);
    }
    return { found: true, code: code, language: s.language, accepted: s.verdict === "OK" };
  }

  function sleep(ms) {
    if (clock && document.hidden) return clock.sleep(ms);
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  // Submits through Codeforces' real form, in a background tab that the
  // codeforces.com half of this script fills in and sends.
  async function submit(p) {
    if (!validProblem(p)) throw new Error("Bad problem id.");
    if (typeof p.code !== "string" || !p.code.trim()) throw new Error("There is no code to submit.");

    const token = Math.random().toString(36).slice(2);
    GM_setValue(PENDING, {
      token: token, stage: "fill", at: Date.now(),
      contestId: p.contestId, index: p.index, code: p.code, lang: p.lang,
    });
    // In front, briefly: Cloudflare's widget does not run in a hidden tab. The
    // codeforces.com half fills the form, waits for the widget to pass and
    // submits; this tab then closes and you are back on the Grind page.
    const tab = GM_openInTab(CF + "/contest/" + p.contestId + "/submit", { active: true, insert: true });
    let keepTab = false;

    try {
      for (let waited = 0; waited < 180000; waited += 500) {
        await sleep(500);
        const job = GM_getValue(PENDING, null);
        if (!job || job.token !== token) throw new Error("The submission was replaced by a newer one.");
        if (job.stage === "done") {
          if (job.result.ok) return { language: job.result.language };
          keepTab = Boolean(job.result.keepTab);
          throw new Error(job.result.error);
        }
      }
      keepTab = true;
      throw new Error("Codeforces did not confirm within 3 minutes. The Codeforces tab is left open.");
    } finally {
      GM_deleteValue(PENDING);
      if (!keepTab) { try { tab.close(); } catch (e) {} }
    }
  }

  // Popup flow (1.6.0): the Grind page opens a small Codeforces window itself
  // (a page may open windows on a click; a userscript tab may only be a full
  // tab), so the submit form shows in a corner instead of taking over the
  // screen. `prepare` stores the job before that window loads the form;
  // `wait` reports how it went, without closing anything — the page owns the
  // window and closes it.
  async function prepare(p) {
    if (!validProblem(p)) throw new Error("Bad problem id.");
    if (typeof p.code !== "string" || !p.code.trim()) throw new Error("There is no code to submit.");
    const token = Math.random().toString(36).slice(2);
    GM_setValue(PENDING, {
      token: token, stage: "fill", at: Date.now(), compact: Boolean(p.compact),
      contestId: p.contestId, index: p.index, code: p.code, lang: p.lang,
    });
    return { token: token, url: CF + "/contest/" + p.contestId + "/submit" };
  }

  async function wait(p) {
    try {
      for (let waited = 0; waited < 180000; waited += 500) {
        await sleep(500);
        const job = GM_getValue(PENDING, null);
        if (!job || job.token !== p.token) return { ok: false, error: "The submission was replaced by a newer one." };
        if (job.stage === "done") return job.result;
      }
      return { ok: false, keepTab: true, error: "Codeforces did not confirm within 3 minutes. The Codeforces window is left open." };
    } finally {
      GM_deleteValue(PENDING);
    }
  }

  async function recent(p) {
    if (!/^[A-Za-z0-9_.-]{3,24}$/.test(p.handle || "")) throw new Error("Bad handle.");
    const r = await request("GET", CF + "/api/user.status?handle=" + encodeURIComponent(p.handle) + "&from=1&count=5");
    let data;
    try { data = JSON.parse(r.text); } catch (e) { throw new Error("Codeforces API is not answering."); }
    if (data.status !== "OK") throw new Error(data.comment || "Codeforces API error.");
    return {
      submissions: data.result.map(function (s) {
        return {
          id: String(s.problem.contestId || "") + s.problem.index,
          verdict: s.verdict || "TESTING",
          tests: s.passedTestCount || 0,
          pretests: s.verdict === "OK" && s.testset === "PRETESTS",
          at: s.creationTimeSeconds,
        };
      }),
    };
  }

  // Your own line of a round's standings. The public API's table leaves out
  // unofficial participants (e.g. untrusted ones in Div. 3), so this reads the
  // "friends" standings page, which always includes you, as you see it.
  async function cfMyRow(p) {
    if (!Number.isInteger(p.contestId) || p.contestId <= 0) throw new Error("Bad contest id.");
    const r = await request("GET", CF + "/contest/" + p.contestId + "/standings/friends/true");
    if (isCheckPage(r)) throw new Error(CHALLENGE);
    const doc = parse(r.text);
    const me = loggedInAs(doc);
    if (!me) return { row: null, loggedIn: false };
    let found = null;
    doc.querySelectorAll("table.standings tr[participantid]").forEach(function (tr) {
      const who = tr.querySelector('a[href*="/profile/"]');
      if (found || !who || who.textContent.trim().toLowerCase() !== me.toLowerCase()) return;
      const cells = Array.prototype.map.call(tr.children, function (td) { return (td.textContent || "").replace(/\s+/g, " ").trim(); });
      found = { rank: cells[0], handle: me, points: cells[2], penalty: cells[3], problems: cells.slice(4), unofficial: /\*/.test(cells[1]) };
    });
    return { row: found, loggedIn: true };
  }

  /* ---------- LeetCode ---------- */

  function lcRequest(method, path, body, referer) {
    return new Promise(function (resolve, reject) {
      const headers = { "Content-Type": "application/json", Referer: referer || LC + "/problemset/", Origin: LC };
      const csrf = GM_getValue(LC_CSRF, "");
      if (csrf) headers["x-csrftoken"] = csrf;
      GM_xmlhttpRequest({
        method: method,
        url: LC + path,
        headers: headers,
        data: body ? JSON.stringify(body) : undefined,
        timeout: 30000,
        onload: function (r) {
          let json = null;
          try { json = JSON.parse(r.responseText || "null"); } catch (e) {}
          resolve({ status: r.status, json: json, text: r.responseText || "" });
        },
        onerror: function () { reject(new Error("LeetCode did not answer.")); },
        ontimeout: function () { reject(new Error("LeetCode took too long to answer.")); },
      });
    });
  }

  async function lcGql(query, variables) {
    const r = await lcRequest("POST", "/graphql/", { query: query, variables: variables || {} });
    if (!r.json || !r.json.data) throw new Error((r.json && r.json.errors && r.json.errors[0].message) || "LeetCode answered " + r.status + ".");
    return r.json.data;
  }

  function lcSlug(s) {
    if (!/^[a-z0-9-]{1,120}$/.test(s || "")) throw new Error("Bad LeetCode name.");
    return s;
  }

  // Who you are on leetcode.com in this browser, and whether run/submit can work.
  async function lcStatus() {
    const d = await lcGql("query { userStatus { isSignedIn username isPremium } }");
    return {
      signedIn: Boolean(d.userStatus && d.userStatus.isSignedIn),
      username: (d.userStatus && d.userStatus.username) || "",
      premium: Boolean(d.userStatus && d.userStatus.isPremium),
      csrf: Boolean(GM_getValue(LC_CSRF, "")),
    };
  }

  // Every problem you solved (status AC) and tried, by name. Needs your login.
  async function lcSolved() {
    const q = "query q($skip: Int, $limit: Int, $f: QuestionListFilterInput) { questionList(categorySlug: \"\", limit: $limit, skip: $skip, filters: $f) { totalNum data { titleSlug } } }";
    async function all(status) {
      const out = [];
      for (let skip = 0; skip < 5000; skip += 100) {
        const d = await lcGql(q, { skip: skip, limit: 100, f: { status: status } });
        const list = d.questionList;
        list.data.forEach(function (x) { out.push(x.titleSlug); });
        if (out.length >= list.totalNum || !list.data.length) break;
      }
      return out;
    }
    const st = await lcStatus();
    if (!st.signedIn) return { signedIn: false, username: "", solved: [], tried: [] };
    return { signedIn: true, username: st.username, solved: await all("AC"), tried: await all("TRIED") };
  }

  // The statement as you see it (Premium and live-contest problems included).
  async function lcQuestion(p) {
    const d = await lcGql(
      "query q($s: String!) { question(titleSlug: $s) { questionId questionFrontendId title titleSlug difficulty isPaidOnly content exampleTestcaseList metaData codeSnippets { langSlug code } topicTags { name } } }",
      { s: lcSlug(p.slug) },
    );
    if (!d.question) throw new Error("No such LeetCode problem.");
    return d.question;
  }

  async function lcCheck(id, limitMs) {
    for (let waited = 0; waited < limitMs; waited += 1000) {
      await sleep(waited < 4000 ? 700 : 1000);
      const r = await lcRequest("GET", "/submissions/detail/" + encodeURIComponent(id) + "/check/");
      if (r.json && r.json.state === "SUCCESS") return r.json;
    }
    throw new Error("LeetCode did not finish judging in time.");
  }

  function needCsrf(r) {
    if (r.status === 403 || r.status === 401) {
      const e = new Error("LeetCode refused the request. Open leetcode.com once in this browser while logged in, then try again.");
      e.code = "NO_CSRF";
      throw e;
    }
  }

  /** A round that is on takes runs and submissions at its own address, as on LeetCode's page. */
  function lcPlace(p) {
    const slug = lcSlug(p.slug);
    return p.contest
      ? { api: "/contest/api/" + lcSlug(p.contest) + "/problems/" + slug, page: LC + "/contest/" + p.contest + "/problems/" + slug + "/" }
      : { api: "/problems/" + slug, page: LC + "/problems/" + slug + "/" };
  }

  // LeetCode's own "Run": your code against the examples or your input, on LeetCode's servers.
  async function lcRun(p) {
    const place = lcPlace(p);
    if (!GM_getValue(LC_CSRF, "")) { const e = new Error("NO_CSRF"); e.code = "NO_CSRF"; throw e; }
    const r = await lcRequest("POST", place.api + "/interpret_solution/",
      { lang: p.lang, question_id: String(p.questionId), typed_code: p.code, data_input: p.input },
      place.page);
    needCsrf(r);
    if (r.status === 429) throw new Error("LeetCode says: too many runs. Wait a few seconds.");
    if (!r.json || !r.json.interpret_id) throw new Error((r.json && (r.json.error || r.json.detail)) || "LeetCode did not accept the run (" + r.status + ").");
    return lcCheck(r.json.interpret_id, 60000);
  }

  // Submit for judging, into the round when it is on.
  async function lcSubmit(p) {
    const place = lcPlace(p);
    if (!GM_getValue(LC_CSRF, "")) { const e = new Error("NO_CSRF"); e.code = "NO_CSRF"; throw e; }
    const r = await lcRequest("POST", place.api + "/submit/",
      { lang: p.lang, question_id: String(p.questionId), typed_code: p.code },
      place.page);
    needCsrf(r);
    if (r.status === 429) throw new Error("LeetCode says: too many submissions. Wait a few seconds.");
    if (!r.json || !r.json.submission_id) throw new Error((r.json && (r.json.error || r.json.detail)) || "LeetCode did not accept the submission (" + r.status + ").");
    const result = await lcCheck(r.json.submission_id, 120000);
    result.submission_id = r.json.submission_id;
    return result;
  }

  // One page (25 rows) of a contest's global ranking.
  async function lcRanking(p) {
    const slug = lcSlug(p.slug);
    const page = Math.max(1, Math.min(2000, Number(p.page) || 1));
    const r = await lcRequest("GET", "/contest/api/ranking/" + slug + "/?pagination=" + page + "&region=global");
    if (!r.json || !r.json.total_rank) throw new Error("LeetCode did not send the ranking (" + r.status + ").");
    return r.json;
  }

  // Whether you are registered for these contests, and your accepted problems in one.
  async function lcContests(p) {
    const slugs = (p.slugs || []).slice(0, 8).map(lcSlug);
    const out = {};
    for (const slug of slugs) {
      const r = await lcRequest("GET", "/contest/api/info/" + slug + "/");
      if (r.json && r.json.contest) out[slug] = Boolean(r.json.registered);
    }
    return { registered: out };
  }

  // Your own row in a contest's ranking (rank, score, per-question results).
  async function lcMyRank(p) {
    const slug = lcSlug(p.slug);
    const r = await lcRequest("GET", "/contest/api/myranking/" + slug + "/?region=global");
    if (!r.json) throw new Error("LeetCode did not send your ranking (" + r.status + ").");
    return { rank: r.json.my_rank || null, submissions: r.json.my_submission || {}, registered: Boolean(r.json.registered) };
  }

  async function lcMyContest(p) {
    const d = await lcGql("query q($s: String!) { contestQuestionList(contestSlug: $s) { titleSlug isAc } }", { s: lcSlug(p.slug) });
    return { accepted: (d.contestQuestionList || []).filter(function (x) { return x.isAc; }).map(function (x) { return x.titleSlug; }) };
  }

  // The same as cfCode, for LeetCode.
  async function lcCode(p) {
    const d = await lcGql(
      "query q($s: String!) { questionSubmissionList(offset: 0, limit: 40, questionSlug: $s) { submissions { id statusDisplay lang timestamp } } }",
      { s: lcSlug(p.slug) },
    );
    const list = d.questionSubmissionList && d.questionSubmissionList.submissions;
    if (!list) throw new Error("Log in to leetcode.com in this browser first.");
    list.sort(function (a, b) { return Number(b.timestamp) - Number(a.timestamp); });
    const s = list.find(function (x) { return x.statusDisplay === "Accepted"; }) || list[0];
    if (!s) return { found: false };
    const detail = (await lcGql("query q($id: Int!) { submissionDetails(submissionId: $id) { code lang { name verboseName } } }", { id: Number(s.id) })).submissionDetails;
    if (!detail || typeof detail.code !== "string") throw new Error("LeetCode did not show the code.");
    return {
      found: true, code: detail.code, lang: detail.lang.name, language: detail.lang.verboseName,
      accepted: s.statusDisplay === "Accepted",
    };
  }

  // For Grind rooms: your failed attempts on one problem between two moments
  // (epoch seconds), up to the first accept. LeetCode shows failed submissions
  // only to you, so the room cannot count them without this.
  async function lcTries(p) {
    const d = await lcGql(
      "query q($s: String!) { questionSubmissionList(offset: 0, limit: 40, questionSlug: $s) { submissions { statusDisplay timestamp } } }",
      { s: lcSlug(p.slug) },
    );
    const list = d.questionSubmissionList;
    if (!list || !list.submissions) throw new Error("Log in to leetcode.com in this browser first.");
    let wrong = 0;
    let accepted = false;
    list.submissions
      .map(function (s) { return { status: s.statusDisplay || "", at: Number(s.timestamp) }; })
      .filter(function (s) { return s.at >= Number(p.since) && s.at <= Number(p.until); })
      .sort(function (a, b) { return a.at - b.at; })
      .forEach(function (s) {
        if (accepted) return;
        if (s.status === "Accepted") accepted = true;
        else if (s.status && !/compile error|pending|judging|internal error/i.test(s.status)) wrong += 1;
      });
    return { wrong: wrong, accepted: accepted };
  }

  /* ---------- Eolymp ---------- */

  function eoCookie() {
    return new Promise(function (resolve) {
      if (typeof GM_cookie === "undefined" || !GM_cookie || !GM_cookie.list) return resolve("");
      const giveUp = setTimeout(function () { resolve(""); }, 2000);
      try {
        GM_cookie.list({ url: EO + "/", name: "access_token" }, function (list, error) {
          clearTimeout(giveUp);
          const c = !error && list && list.find(function (x) { return x.name === "access_token"; });
          resolve(c ? decodeURIComponent(c.value) : "");
        });
      } catch (e) { clearTimeout(giveUp); resolve(""); }
    });
  }

  // A tab in the background, closed again after a second or two. `stale` is a login
  // Eolymp has just refused: then its page is given the time to renew it.
  async function eoFromTab(stale) {
    const ask = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    GM_deleteValue(EO_LOGIN);
    GM_setValue(EO_ASK, { stale: stale ? fingerprint(stale) : "" });
    const tab = GM_openInTab(EO + "/#grind-login=" + ask, { active: false, insert: true });
    try {
      for (const started = Date.now(); Date.now() - started < 20000; await sleep(250)) {
        const got = GM_getValue(EO_LOGIN, null);
        if (got && got.ask === ask) return got.token;
      }
      return "";
    } finally {
      GM_deleteValue(EO_LOGIN);
      GM_deleteValue(EO_ASK);
      try { tab.close(); } catch (e) {}
    }
  }

  function eoCall(path, body, token) {
    return new Promise(function (resolve, reject) {
      GM_xmlhttpRequest({
        method: body ? "POST" : "GET", url: EO_API + path, timeout: 25000, anonymous: true,
        headers: { "content-type": "application/json", authorization: "Bearer " + token },
        data: body ? JSON.stringify(body) : undefined,
        onload: function (r) {
          let j = null;
          try { j = JSON.parse(r.responseText); } catch (e) {}
          resolve({ status: r.status, body: j || {} });
        },
        onerror: function () { reject(new Error("Eolymp did not answer.")); },
        ontimeout: function () { reject(new Error("Eolymp took too long to answer.")); },
      });
    });
  }

  function eoRefused(r) {
    return r.status === 401 || (r.body.errors || []).some(function (e) { return /unauthenticated/i.test(e.message); });
  }

  /** `quiet`: only what can be known without opening a tab. */
  async function eoAsk(path, body, quiet) {
    const tries = [
      function () { return eoToken; },
      eoCookie,
      function (last) { return quiet ? "" : eoFromTab(last); },
    ];
    let last = "";
    for (const next of tries) {
      const token = await next(last);
      if (!token || token === last) continue;
      const r = await eoCall(path, body, token);
      if (!eoRefused(r)) {
        eoToken = token;
        const error = (r.body.errors && r.body.errors[0]) || (r.status >= 400 ? r.body : null);
        if (error) {
          const text = String(error.message || "");
          if (/exhausted|too many/i.test(text) || r.status === 429) throw new Error("Eolymp allows one submission every few seconds. Wait a moment, then try again.");
          throw new Error(text ? "Eolymp: " + text : "Eolymp refused the request.");
        }
        return r.body;
      }
      last = token;
      eoToken = "";
    }
    const e = new Error(EO_SIGN_IN);
    e.code = "SIGN_IN";
    throw e;
  }
  async function eoGql(query, quiet) {
    return (await eoAsk("/graphql", { query: query }, quiet)).data;
  }
  function eoNumber(v, what) {
    if (!/^[A-Za-z0-9]{1,40}$/.test(String(v || ""))) throw new Error("Bad " + what + ".");
    return String(v);
  }

  async function eoStatus(p) {
    try {
      const d = await eoGql("{ viewer { nickname } }", !p.wake);
      return { signedIn: Boolean(d.viewer && d.viewer.nickname), username: (d.viewer && d.viewer.nickname) || "" };
    } catch (e) {
      if (e.code === "SIGN_IN") return { signedIn: false, username: "" };
      throw e;
    }
  }

  /** A read inside a contest, with a login that is known to work. */
  async function eoIn(contest, fields) {
    const r = await eoCall("/graphql", { query: '{ contest(id: "' + contest + '") { ' + fields + " } }" }, eoToken);
    const errors = r.body.errors || [];
    if (r.status === 429 || errors.some(function (e) { return /exhausted|unavailable|deadline/i.test(e.message); })) {
      throw new Error("Eolymp is busy. Try again in a minute.");
    }
    const c = r.body.data && r.body.data.contest;
    if (!c) throw new Error("Eolymp did not show this contest. Try again in a minute.");
    return c;
  }

  /**
   * A contest as you may see it: whether you are in it, its problems and your score.
   * Eolymp shows the problems only to who joined and started, also after the end; to
   * anyone else this says so. It changes nothing.
   */
  async function eoContest(p) {
    const id = eoNumber(p.contest, "contest");
    // First a login that works, so whatever is refused next is about the contest.
    await eoGql("{ viewer { nickname } }", !p.wake);
    const c = await eoIn(id, "status participationMode viewer { id status startAt endAt score { score breakdown { problemId score percentage attempts solved } } } problems(first: 100, locale: \"en\") { nodes { id index title type problemId problemNumber problemSpaceId } }");
    const nodes = ((c.problems && c.problems.nodes) || []).slice().sort(function (a, b) { return a.index - b.index; });
    const me = c.viewer;
    const score = me && me.score;
    return {
      status: c.status,
      ownClock: c.participationMode === "VIRTUAL",
      joined: Boolean(me && me.id),
      viewer: (me && me.status) || "",
      until: (me && Date.parse(me.endAt)) || 0,
      points: score ? score.score || 0 : null,
      problems: nodes.map(function (x) {
        const archive = x.problemId && (!x.problemSpaceId || /^[0-]+$/.test(x.problemSpaceId));
        const mine = ((score && score.breakdown) || []).find(function (s) { return s.problemId === x.id || s.problemId === x.problemId; });
        return {
          ref: String(x.id || ""), id: archive ? String(x.problemId) : "", number: archive && x.problemNumber ? String(x.problemNumber) : "",
          name: x.title || "", type: x.type,
          solved: Boolean(mine && mine.solved), tries: (mine && mine.attempts) || 0, points: mine ? mine.score || 0 : 0,
        };
      }),
    };
  }

  /** Which of these contests you are in; for the cards, so it never opens a tab. */
  async function eoJoined(p) {
    const ids = (p.contests || []).slice(0, 30).map(function (id) { return eoNumber(id, "contest"); });
    if (!ids.length) return { joined: [] };
    const d = await eoGql("{ viewer { nickname } " + ids.map(function (id, i) { return "c" + i + ': contest(id: "' + id + '") { viewer { id } }'; }).join(" ") + " }", true);
    return { joined: ids.filter(function (id, i) { const c = d["c" + i]; return Boolean(c && c.viewer && c.viewer.id); }) };
  }

  /**
   * Joins a contest, and with `start` begins it, when you press the button for it.
   * Where everyone has a clock of their own, starting is what sets yours going.
   */
  async function eoJoin(p) {
    const id = eoNumber(p.contest, "contest");
    let now = await eoContest(p);
    if (!now.joined) {
      await eoAsk("/contests/" + id + "/join", {});
      now = await eoContest(p);
    }
    if (p.start && !now.problems.length && (now.viewer === "READY" || now.viewer === "WAITING")) {
      await eoAsk("/contests/" + id + "/start", {});
      now = await eoContest(p);
    }
    return now;
  }

  /** A problem as the contest shows it; the archive may still hide it. */
  async function eoStatement(p) {
    const path = "/contests/" + eoNumber(p.contest, "contest") + "/problems/" + eoNumber(p.ref, "problem");
    const got = await Promise.all([eoAsk(path + "/statements"), eoAsk(path + "/examples").catch(function () { return {}; })]);
    const all = got[0].items || [];
    const by = function (l) { return all.find(function (x) { return x.locale === l; }); };
    const pick = by(p.locale) || by("en") || by("az") || by("ru") || all[0];
    if (!pick || !pick.content) throw new Error("Eolymp has no statement for this problem.");
    return {
      title: pick.title || "", locale: pick.locale, languages: all.map(function (x) { return x.locale; }), render: pick.content,
      samples: (got[1].items || []).slice().sort(function (a, b) { return a.index - b.index; })
        .map(function (x) { return { input: x.inputUrl || "", output: x.answerUrl || "" }; }),
    };
  }

  async function eoSubmit(p) {
    if (typeof p.code !== "string" || !p.code.trim()) throw new Error("There is no code to submit.");
    if (!/^[a-z]+:[a-z0-9.-]{1,40}$/.test(p.lang || "")) throw new Error("Eolymp does not have this language.");
    const r = p.contest
      ? await eoAsk("/contests/" + eoNumber(p.contest, "contest") + "/problems/" + eoNumber(p.ref, "problem") + "/submissions", { lang: p.lang, source: p.code })
      : await eoAsk("/submissions", { problemId: eoNumber(p.problem, "problem number"), lang: p.lang, source: p.code });
    const id = r.submissionId || r.submission_id;
    if (!id) throw new Error("Eolymp did not confirm the submission.");
    return { submissionId: String(id) };
  }

  async function eoVerdict(p) {
    const one = 'submission(id: "' + eoNumber(p.submissionId, "submission") + '") { status verdict score cost }';
    const d = await eoGql(p.contest ? '{ contest(id: "' + eoNumber(p.contest, "contest") + '") { ' + one + " } }" : "{ " + one + " }").then(function (x) { return p.contest ? x.contest : x; });
    const s = d.submission || {};
    const part = s.verdict && s.verdict !== "ACCEPTED" && s.score > 0 && s.cost > 0;
    return {
      status: s.status || "PENDING",
      verdict: s.verdict && s.verdict !== "NO_VERDICT" ? s.verdict : "",
      score: part ? Math.round(s.score) + " of " + Math.round(s.cost) + " points" : "",
    };
  }

  /** For VS Code: submits and waits for the verdict. */
  async function eoJudge(p) {
    const sent = await eoSubmit(p);
    let last = { status: "PENDING", verdict: "", score: "" };
    for (const started = Date.now(); Date.now() - started < 140000; ) {
      await sleep(2000);
      last = await eoVerdict({ submissionId: sent.submissionId, contest: p.contest }).catch(function () { return last; });
      if (last.verdict || last.status === "ERROR" || last.status === "FAILURE") break;
    }
    return last;
  }

  /**
   * Problems you sent something to and never got accepted; Eolymp shows those to you
   * alone. For the marks in a list, so it never opens a tab.
   */
  async function eoTried(p) {
    const member = eoNumber(p.member, "member");
    const tried = new Set(), solved = new Set();
    let username = "", pages = 0, total = 1;
    while (pages < 20 && pages * 100 < total) {
      const d = await eoGql('{ viewer { nickname } submissions(first: 100, offset: ' + pages * 100 + ', filters: { memberId: { in: ["' + member + '"] } }) { totalCount nodes { verdict problem { id } } } }', true);
      username = (d.viewer && d.viewer.nickname) || "";
      const got = d.submissions || {};
      total = got.totalCount || 0;
      pages++;
      for (const s of got.nodes || []) {
        if (!s.problem || !s.verdict || s.verdict === "NO_VERDICT") continue;
        (s.verdict === "ACCEPTED" ? solved : tried).add(String(s.problem.id));
      }
    }
    return { username: username, pages: pages, tried: Array.from(tried).filter(function (id) { return !solved.has(id); }) };
  }

  /** A short code stands in its address, "data:text/plain;base64,…". */
  function eoInline(url) {
    const m = /^data:([^,]*),([\s\S]*)$/.exec(url);
    if (!m) return "";
    if (!/;base64$/i.test(m[1])) return decodeURIComponent(m[2]);
    const bytes = Uint8Array.from(atob(decodeURIComponent(m[2])), function (c) { return c.charCodeAt(0); });
    return new TextDecoder().decode(bytes);
  }

  // Your last accepted code for a problem, or the last one sent. One in a language
  // Grind's editor has goes first; the list has no code in it, only the submission does.
  async function eoCode(p) {
    const d = await eoGql('{ submissions(first: 100, filters: { problemId: { in: ["' + eoNumber(p.problem, "problem number") + '"] } }) { nodes { id verdict submittedAt runtime { name } } } }');
    const list = ((d.submissions && d.submissions.nodes) || []).slice().sort(function (a, b) { return Date.parse(b.submittedAt) - Date.parse(a.submittedAt); });
    const nameOf = function (x) { return (x.runtime && x.runtime.name) || ""; };
    const known = function (x) { return /Py|C\+\+|G\+\+|Clang|Kotlin/i.test(nameOf(x)); };
    const accepted = list.filter(function (x) { return x.verdict === "ACCEPTED"; });
    const s = accepted.find(known) || accepted[0] || list.find(known) || list[0];
    if (!s) return { found: false };
    const one = (await eoAsk("/submissions/" + eoNumber(s.id, "submission"))).submission || {};
    let code = one.source || eoInline(one.sourceUrl || "");
    if (!code && /^https:\/\/eolympusercontent\.com\//.test(one.sourceUrl || "")) {
      const file = await request("GET", one.sourceUrl).catch(function () { return { status: 0 }; });
      if (file.status === 200) code = file.text;
    }
    if (!code) throw new Error("Eolymp did not show the code.");
    return { found: true, code: code, language: nameOf(s) || one.lang || "", accepted: s.verdict === "ACCEPTED" };
  }

  const handlers = {
    eoContest: eoContest, eoJoin: eoJoin, eoJoined: eoJoined, eoStatement: eoStatement, eoStatus: eoStatus, eoSubmit: eoSubmit, eoVerdict: eoVerdict, eoCode: eoCode, eoTried: eoTried,
    statement: statement, submit: submit, prepare: prepare, wait: wait, recent: recent,
    registered: registered, my: my, cfMyRow: cfMyRow, cfCode: cfCode,
    lcStatus: lcStatus, lcSolved: lcSolved, lcQuestion: lcQuestion, lcRun: lcRun, lcSubmit: lcSubmit,
    lcRanking: lcRanking, lcContests: lcContests, lcMyContest: lcMyContest, lcMyRank: lcMyRank, lcTries: lcTries, lcCode: lcCode, vscode: vscode,
  };

  window.addEventListener("message", async function (e) {
    if (e.origin !== window.location.origin || !e.data || e.data.source !== "grind-page") return;
    const type = e.data.type;
    if (type === "ping") return reply({ type: "hello", version: VERSION });
    if (type === "can-load") { canLoad = true; return; }
    if (type === "loaded") {
      const take = wanted.get(e.data.reqId);
      return take && take(e.data);
    }
    const fn = handlers[type];
    if (!fn) return;
    try {
      reply({ type: "result", reqId: e.data.reqId, ok: true, data: await fn(e.data.payload || {}) });
    } catch (err) {
      reply({ type: "result", reqId: e.data.reqId, ok: false, error: String((err && err.message) || err), code: (err && err.code) || "" });
    }
  });

  reply({ type: "hello", version: VERSION });

  startClock(lookForWork);
  window.addEventListener("pagehide", function () {
    const lead = GM_getValue(LEAD, null);
    if (lead && lead.id === ME) GM_deleteValue(LEAD); // the next tab may start at once
  });
})();
