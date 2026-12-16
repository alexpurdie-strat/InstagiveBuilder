/* A small in-memory job runner: long work (a video, a PDF, an export) reports steps and progress, and the builder
   polls it. The server and the browser version each keep their own instance. */
import type { Job, JobStep } from "./api.ts";

export interface JobCtx {
  job: Job;
  start(label: string, detail?: string): void;
  done(label: string, detail?: string): void;
  skip(label: string, detail?: string): void;
  setSteps(labels: string[]): void; // replaces steps that haven't started yet
  progress(p: number): void;
  log(line: string): void;
}

const LOG_LINES = 60;

export function jobRunner(maxConcurrent = 2) {
  const jobs = new Map<string, Job>();
  let running = 0;
  const queue: (() => void)[] = [];

  function prune() {
    const cutoff = Date.now() - 2 * 3600_000;
    for (const [id, j] of jobs) if (j.finishedAt && Date.parse(j.finishedAt) < cutoff) jobs.delete(id);
  }

  function startJob<R>(kind: Job["kind"], labels: string[], fn: (ctx: JobCtx) => Promise<R>): Job<R> {
    prune();
    const job: Job<R> = {
      id: `${kind}-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`,
      kind, status: "queued",
      steps: labels.map((label) => ({ label, status: "pending" })),
      progress: 0, log: [], startedAt: new Date().toISOString(),
    };
    jobs.set(job.id, job);
    const find = (label: string): JobStep => {
      let s = job.steps.find((x) => x.label === label);
      if (!s) { s = { label, status: "pending" }; job.steps.push(s); }
      return s;
    };
    const ctx: JobCtx = {
      job,
      start(label, detail) { const s = find(label); s.status = "running"; if (detail) s.detail = detail; job.progress = 0; },
      done(label, detail) { const s = find(label); s.status = "done"; if (detail !== undefined) s.detail = detail; job.progress = 1; },
      skip(label, detail) { const s = find(label); s.status = "skipped"; if (detail !== undefined) s.detail = detail; },
      setSteps(next) {
        const kept = job.steps.filter((s) => s.status !== "pending");
        job.steps = [...kept, ...next.filter((l) => !kept.some((k) => k.label === l)).map((label) => ({ label, status: "pending" as const }))];
      },
      progress(p) { job.progress = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0)); },
      log(line) {
        job.log.push(line.length > 400 ? line.slice(0, 400) + "…" : line);
        if (job.log.length > LOG_LINES) job.log.splice(0, job.log.length - LOG_LINES);
      },
    };
    const exec = async () => {
      running++;
      job.status = "running";
      try {
        job.result = await fn(ctx);
        job.status = "done";
        job.progress = 1;
      } catch (e) {
        const msg = (e as Error)?.message || String(e);
        job.status = "error";
        job.error = msg;
        const s = job.steps.find((x) => x.status === "running");
        if (s) { s.status = "error"; s.detail = msg.split("\n")[0].slice(0, 300); }
        ctx.log(`Error: ${msg}`);
        console.error(`[instagive] ${job.kind} job ${job.id} failed: ${msg}`);
      } finally {
        job.finishedAt = new Date().toISOString();
        running--;
        queue.shift()?.();
      }
    };
    if (running < maxConcurrent) void exec();
    else queue.push(() => void exec());
    return job;
  }

  return { startJob, getJob: (id: string) => jobs.get(id) };
}
