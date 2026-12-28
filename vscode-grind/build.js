/**
 * Programs on this computer: finding them, running them, and compiling a
 * solution once for all of its tests.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const WINDOWS = process.platform === "win32";
const MAX_OUTPUT = 1_000_000;

/** Where a command is, or null. Windows finds kotlinc.bat by "kotlinc", Node does not. */
export function which(command, env = process.env) {
  const names =
    !WINDOWS || /\.(exe|bat|cmd)$/i.test(command)
      ? [command]
      : [".exe", ".bat", ".cmd"].map((e) => command + e);
  const folders = /[\\/]/.test(command)
    ? [""]
    : (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  for (const folder of folders)
    for (const name of names) {
      const file = path.join(folder.replace(/^"|"$/g, ""), name);
      try {
        // lstat: Python from the Microsoft Store is a link stat cannot follow.
        if (!lstatSync(file).isDirectory()) return file;
      } catch {}
    }
  return null;
}

/** Runs one program. Never throws: whatever went wrong is in the result. */
export function runOne(command, args, input, { cwd, timeout, signal }) {
  return new Promise((resolve) => {
    const started = performance.now();
    let out = "";
    let err = "";
    let stop = "";
    const options = {
      cwd,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" },
    };
    // A .bat needs cmd.exe. Its arguments are ours and never hold a space.
    const batch = WINDOWS && /\.(bat|cmd)$/i.test(command);
    const child = batch
      ? spawn(`"${command}" ${args.join(" ")}`, { ...options, shell: true })
      : spawn(command, args, options);
    const kill = (why) => {
      if (stop) return;
      stop = why;
      // Killing cmd.exe alone would leave what it started running.
      if (batch)
        spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
          windowsHide: true,
          stdio: "ignore",
        }).on("error", () => child.kill());
      else child.kill();
    };
    const timer = setTimeout(() => kill("time"), timeout);
    const abort = () => kill("cancelled");
    signal?.addEventListener("abort", abort, { once: true });
    const done = (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve({
        stdout: out,
        stderr: err,
        error,
        stop,
        ms: Math.round(performance.now() - started),
      });
    };
    child.stdout.setEncoding("utf8").on("data", (d) => {
      out += d;
      if (out.length > MAX_OUTPUT) kill("output");
    });
    child.stderr.setEncoding("utf8").on("data", (d) => {
      if (err.length < 20_000) err += d;
    });
    child.stdin.on("error", () => {}); // a program may end before reading everything
    child.on("error", (e) => done(e.message));
    child.on("close", (code) => done(code && !stop ? `Exit code ${code}` : ""));
    child.stdin.end(input.endsWith("\n") ? input : `${input}\n`);
  });
}

const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 24);

/**
 * Compiles in a folder of its own among the system's temporary files, one per
 * solution, under a plain name: problem names hold spaces, "&" and more.
 * Unchanged code is not compiled again.
 */
export async function compile(file, { source, output, command, args, signal }) {
  const dir = path.join(tmpdir(), "grind-build", hash(file.toLowerCase()));
  const code = await readFile(file, "utf8");
  const made = path.join(dir, output);
  const stamp = path.join(dir, "stamp");
  const want = hash([command, ...args, code].join("\0"));
  if (existsSync(made) && (await readFile(stamp, "utf8").catch(() => "")) === want)
    return { dir, failed: null };
  await mkdir(dir, { recursive: true });
  await rm(stamp, { force: true });
  await writeFile(path.join(dir, source), code);
  const r = await runOne(command, args, "", { cwd: dir, timeout: 120_000, signal });
  if (r.stop === "time") throw new Error("Compiling took longer than two minutes.");
  if (r.stop || r.error) return { dir, failed: r };
  await writeFile(stamp, want);
  return { dir, failed: null };
}
