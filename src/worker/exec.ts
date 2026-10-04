/**
 * Safe process execution: no shell, argument arrays only, per-process resource limits via
 * prlimit (when available), hard timeout and cancellation that kill the whole process group.
 */
import { spawn, spawnSync } from "node:child_process";
import { config } from "@/lib/config";

export class ExecError extends Error {
  constructor(
    message: string,
    public readonly cmd: string,
    public readonly exitCode: number | null,
    public readonly stderrTail: string,
    public readonly kind: "exit" | "timeout" | "canceled" | "spawn",
  ) {
    super(message);
  }
}

export interface ExecOptions {
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  /** Collect stdout (max 16 MB). */
  captureStdout?: boolean;
  /** Max CPU seconds for the process (prlimit --cpu). */
  cpuSeconds?: number;
  /** Data written to stdin. */
  stdin?: string | Buffer;
}

let prlimitAvailable: boolean | null = null;
function hasPrlimit(): boolean {
  if (prlimitAvailable === null) {
    try {
      prlimitAvailable = spawnSync("prlimit", ["--version"], { stdio: "ignore" }).status === 0;
    } catch {
      prlimitAvailable = false;
    }
  }
  return prlimitAvailable;
}

/** Minimal environment for child processes: no secrets from the worker env leak into tools. */
export function baseEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: process.env.NODE_ENV ?? "production",
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: extra.HOME ?? config.tmpDir,
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    TMPDIR: extra.TMPDIR ?? config.tmpDir,
    OMP_THREAD_LIMIT: "2",
    MAGICK_CONFIGURE_PATH: process.env.MAGICK_CONFIGURE_PATH ?? "",
    ...extra,
  } as NodeJS.ProcessEnv;
}

export function exec(cmd: string, args: string[], opts: ExecOptions = {}): Promise<{ stdout: string; stderrTail: string }> {
  const timeoutMs = opts.timeoutMs ?? config.jobTimeoutSeconds * 1000;
  let file = cmd;
  let argv = args;
  if (hasPrlimit()) {
    const limits = [`--fsize=${config.maxOutputBytes}`, "--nofile=1024", "--core=0"];
    if (opts.cpuSeconds) limits.push(`--cpu=${opts.cpuSeconds}`);
    file = "prlimit";
    argv = [...limits, "--", cmd, ...args];
  }
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new ExecError("abgebrochen", cmd, null, "", "canceled"));
    const child = spawn(file, argv, {
      cwd: opts.cwd,
      env: opts.env ?? baseEnv(),
      detached: true, // own process group → we can kill children (e.g. soffice.bin) too
      stdio: [opts.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "";
    let stdoutBytes = 0;
    let stderrTail = "";
    let outBuf = "";
    let errBuf = "";
    let finished = false;
    let killedFor: "timeout" | "canceled" | null = null;

    const killGroup = (sig: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, sig);
      } catch {
        /* already gone */
      }
    };
    const terminate = (why: "timeout" | "canceled") => {
      if (finished) return;
      killedFor = why;
      killGroup("SIGTERM");
      setTimeout(() => killGroup("SIGKILL"), 3000).unref();
    };
    const timer = setTimeout(() => terminate("timeout"), timeoutMs);
    const onAbort = () => terminate("canceled");
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(opts.stdin);
    }

    child.stdout!.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      if (opts.captureStdout && stdoutBytes < 16 * 1024 * 1024) {
        stdout += s;
        stdoutBytes += d.length;
      }
      if (opts.onStdoutLine) {
        outBuf += s;
        let i;
        while ((i = outBuf.indexOf("\n")) >= 0) {
          opts.onStdoutLine(outBuf.slice(0, i));
          outBuf = outBuf.slice(i + 1);
        }
      }
    });
    child.stderr!.on("data", (d: Buffer) => {
      const s = d.toString("utf8");
      stderrTail = (stderrTail + s).slice(-8000);
      if (opts.onStderrLine) {
        errBuf += s;
        let i;
        while ((i = errBuf.search(/[\r\n]/)) >= 0) {
          opts.onStderrLine(errBuf.slice(0, i));
          errBuf = errBuf.slice(i + 1);
        }
      }
    });
    child.on("error", (e) => {
      finished = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      reject(new ExecError(`${cmd} konnte nicht gestartet werden: ${e.message}`, cmd, null, "", "spawn"));
    });
    child.on("close", (code, sig) => {
      finished = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      // Make sure no orphaned grandchildren survive.
      killGroup("SIGKILL");
      if (killedFor) return reject(new ExecError(killedFor === "timeout" ? "Zeitlimit überschritten" : "abgebrochen", cmd, code, stderrTail, killedFor));
      if (code !== 0) {
        const sigInfo = sig ? ` (Signal ${sig})` : "";
        return reject(new ExecError(`${cmd} beendet mit Code ${code}${sigInfo}`, cmd, code, stderrTail, "exit"));
      }
      resolve({ stdout, stderrTail });
    });
  });
}

/** Checks whether a binary can be executed. */
export function which(cmd: string, args = ["--version"]): boolean {
  try {
    const r = spawnSync(cmd, args, { stdio: "ignore", timeout: 20_000, env: baseEnv() });
    return r.error === undefined && r.status !== null;
  } catch {
    return false;
  }
}
