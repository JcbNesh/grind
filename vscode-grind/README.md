# Grind for Codeforces, LeetCode & Eolymp

Solve problems from [jcbnesh.com/grind](https://jcbnesh.com/grind) in VS Code: the statement on the left, your code in the middle, tests below it.

![A problem open in VS Code](https://jcbnesh.com/grind-vscode.png)

This extension works together with that site and a small browser helper.

## Set up, once

1. Follow the steps on [jcbnesh.com/grind/setup](https://jcbnesh.com/grind/setup). They add the Grind helper (a Tampermonkey script, 2.11.0 or newer) to Chrome.
2. Log in to codeforces.com, leetcode.com or eolymp.com in the same Chrome.

## Use

Choose **Codeforces**, **LeetCode** or **Eolymp** at the top of the Grind panel to see that site's problems right in VS Code: by rating or difficulty and by **Topics**, with a search, or a random one. The list needs no browser; a statement comes through an open Grind tab in Chrome. The very first time, start from the site, so that Chrome and VS Code know each other:

1. On the site, open a problem, contest or room, press **VS Code** and choose a language. A problem gives one file; a contest or room gives one for each of its problems.
2. From a practice problem you can go on without the site: **‹ ›** above the statement walk through your set, the button between them opens it and lets you choose another (say, 1000–1100), and the search finds any problem by name or ID. A file is made only for the problem you open. The statements come through an open Grind tab in Chrome; the next ten are fetched ahead, so those also open without it.
3. Write the solution and press **Run tests** (Ctrl+Alt+R). You can add tests of your own.
4. Press **Submit** (Ctrl+Enter in the code, or Ctrl+Alt+S). The verdict shows up here, and your accepted code on the site.

Solved problems have a green ✓, also in VS Code's file list. After an accept, **Next ›** goes on. Eolymp's statements can be read in their other languages. In a room's race the scoreboard is beside the statement.

If a statement or its tests are missing, **⟳** above the statement loads them again. The statement and the tests each have a text size of their own (**A− A+**).

**Submit sends your code at once, without asking.** In a live round a wrong answer can cost a penalty.

|            | Codeforces                                                         | LeetCode                                                       | Eolymp              |
| ---------- | ------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------- |
| Languages  | Python, C++, Kotlin                                                | Python, C++, Kotlin, JavaScript, TypeScript                    | Python, C++, Kotlin |
| Tests run  | on your computer                                                   | on LeetCode                                                    | on your computer    |
| Tests need | Python, `g++`, or `kotlinc` with Java                              | a Grind tab open in Chrome                                     | as for Codeforces   |
| Submit     | a small Codeforces window opens in the corner and closes by itself | in the background; without a Grind tab, in such a small window | as on LeetCode      |

## Contests

- Press **VS Code** on the page of a contest that has not started: VS Code counts down and opens the problems when they are out. Keep the page open.
- During a round, Submit goes into the round. The time left and the problems you solved are above the statement.
- On Codeforces, "Pretests passed" is not final: the system tests come after the round.
- Contest rules are yours to follow, also for AI suggestions in your editor.

## Your files and your login

- Opening a problem again never overwrites a file. Choosing another language makes a second file.
- A `template.py`, `template.cpp` or `template.kt` in your Grind folder becomes the start of every new Codeforces or Eolymp file.
- Your logins stay in your browser. The extension talks only to the helper, on this computer (127.0.0.1), and asks Codeforces' public API for a verdict that takes long.

Made and tested on Windows. On macOS and Linux it is untested, and you close the Codeforces window yourself.

Not affiliated with Codeforces, LeetCode or Eolymp. [Source and issues](https://github.com/JcbNesh/grind)
