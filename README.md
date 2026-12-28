<div align="center">

<img src="./vscode-grind/media/icon.png" alt="" width="96" />

# Grind

**Codeforces, LeetCode and Eolymp in one place.** Practice sets, contests, races with friends, stats, and a VS Code extension.

[**Open Grind**](https://jcbnesh.com/grind) · [Set it up](https://jcbnesh.com/grind/setup) · [VS Code extension](https://marketplace.visualstudio.com/items?itemName=jcbnesh.grind-codeforces-leetcode)

<img src="./docs/vscode.png" alt="A Codeforces problem open in VS Code: the statement on the left, the code beside it, the sample test passed below" />

</div>

## What it does

- **VS Code.** One click turns a problem, a contest or a whole room into files. Read the statement, run the tests and submit without leaving the editor.
- **Rooms.** Race your friends on the same problems, with a shared clock, a live scoreboard and chat. One race can mix problems from several sites.
- **Code editor.** Write, run and submit on the site itself.
- **Contests.** Upcoming and past rounds, with your verdicts next to the problems. Eolymp's contests are a list that opens eolymp.com.
- **Stats.** Strong and weak topics, accuracy, streaks and solving time.

| A race (demo players) | The code editor |
| --- | --- |
| <img src="./docs/room.png" alt="Scoreboard of a race with three players and the chat beside it" /> | <img src="./docs/editor.png" alt="A problem statement beside the code editor, with the sample test accepted" /> |

## How the parts work together

```mermaid
flowchart LR
  site["jcbnesh.com/grind"] <--> helper["Grind helper<br/>in your browser"]
  helper <--> judges["Codeforces<br/>LeetCode<br/>Eolymp"]
  helper <-- "127.0.0.1 only" --> code["VS Code extension"]
```

A website cannot submit to these sites for you, and it should not ask for your password. So a small userscript, the helper, does it from your own browser, where you are already logged in.

- **Your logins stay in your browser.** Neither the site nor the extension ever sees them. For Eolymp the helper reads the login your browser already has and sends it to Eolymp's own API only.
- **The extension and the helper talk on your computer only.** The local port is open only while something is handed over or a LeetCode or Eolymp problem is open, and it answers only to a secret key.
- **Scores in a room are checked.** An accepted solution counts only after the server has read it from the site itself.
- **What a room gets to know:** your username, and for LeetCode your list of solved problems and your number of wrong tries.

## What is in this repository

| Path | What it is |
| --- | --- |
| [`vscode-grind/`](./vscode-grind) | The VS Code extension. Plain JavaScript modules, no dependencies, no build step |
| [`public/grind-helper.user.js`](./public/grind-helper.user.js) | The browser helper, a Tampermonkey userscript |
| [`public/grind.vsix`](./public/grind.vsix) | The packed extension, to install by hand |
| [`scripts/`](./scripts) | Packs the extension, and tests its logic |

The website and its server are not here. They are part of my portfolio, built with Next.js, TypeScript and Postgres.

## Try the code

Needs Node 22 or newer, and Python for the tests.

```bash
npm test         # the extension's logic, without VS Code
npm run build    # packs vscode-grind/ into public/grind.vsix
```

To try a changed extension, run **Extensions: Install from VSIX…** in VS Code and pick `public/grind.vsix`.

## Good to know

- Tested on Windows with Chrome. macOS and Linux are untested.
- Submit sends your code at once, without asking. In a live round a wrong answer can cost a penalty.
- Something broken or missing? [Open an issue](https://github.com/JcbNesh/grind/issues).

Made by [Yagub Ismayilli](https://jcbnesh.com). Not affiliated with Codeforces, LeetCode or Eolymp.
