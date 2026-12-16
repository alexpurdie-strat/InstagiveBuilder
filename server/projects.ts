/* Project storage. One folder per project under ROOT/projects/<slug>/:
     project.json  builder-owned  { slug, name, createdAt, updatedAt, config, qa }
     assets.json   server-owned   Record<path, AssetInfo>
     export.json   server-owned   ExportInfo of the last export
     assets/…  qr/…  uploads/…
   Deleting moves the folder to projects/.trash/<slug>-<timestamp>. */
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./render.ts";
import { isInside } from "./static.ts";
import { measureAsset } from "./pipeline.ts";
import { blankConfig, normalizeConfig } from "../shared/schema.ts";
import type { FilledMarks, AssetInfo, Config, ExportInfo, Project, QaRun } from "../shared/schema.ts";
import type { ProjectSummary } from "../shared/api.ts";
import { slugify } from "../shared/rich.ts";

export const PROJECTS_DIR = path.join(ROOT, "projects");
export const EXPORTS_DIR = path.join(ROOT, "exports");

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const isSlug = (s: unknown): s is string => typeof s === "string" && SLUG_RE.test(s);

export function projectDir(slug: string): string {
  if (!isSlug(slug)) throw new HttpError(404, `No project “${slug}”.`);
  return path.join(PROJECTS_DIR, slug);
}

/* A project-relative path ("assets/videos/x.mp4") -> absolute path, refusing anything that escapes the folder. */
export function resolveInProject(slug: string, rel: unknown): string {
  if (typeof rel !== "string" || !rel.trim()) throw new HttpError(400, "Missing file path.");
  const clean = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  if (clean.split("/").some((seg) => seg === "..")) throw new HttpError(400, `Bad path “${rel}”.`);
  const dir = projectDir(slug);
  const abs = path.resolve(dir, clean);
  if (!isInside(dir, abs) || abs === dir) throw new HttpError(400, `Bad path “${rel}”.`);
  return abs;
}

export const toRel = (slug: string, abs: string) => path.relative(projectDir(slug), abs).split(path.sep).join("/");

/* ---------- small fs helpers ---------- */

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.promises.readFile(file, "utf8")) as T;
  } catch (e: any) {
    if (e?.code === "ENOENT") return fallback;
    throw e;
  }
}

export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2) + "\n");
  await fs.promises.rename(tmp, file);
}

export const exists = (p: string) => fs.promises.access(p).then(() => true, () => false);

/* Serialize read-modify-write cycles per key (assets.json, project.json). */
const locks = new Map<string, Promise<unknown>>();
export function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return next;
}

const now = () => new Date().toISOString();

/* ---------- project.json ---------- */

interface StoredProject { slug: string; name: string; createdAt: string; updatedAt: string; config: Config; qa: QaRun | null; filled?: FilledMarks }

async function readStored(slug: string): Promise<StoredProject> {
  const file = path.join(projectDir(slug), "project.json");
  const p = await readJson<StoredProject | null>(file, null);
  if (!p) throw new HttpError(404, `No project “${slug}”.`);
  return p;
}

export async function readProject(slug: string): Promise<Project> {
  const dir = projectDir(slug);
  const stored = await readStored(slug);
  const assets = await readJson<Record<string, AssetInfo>>(path.join(dir, "assets.json"), {});
  const lastExport = await readJson<ExportInfo | null>(path.join(dir, "export.json"), null);
  return {
    slug,
    name: stored.name || slug,
    createdAt: stored.createdAt || now(),
    updatedAt: stored.updatedAt || stored.createdAt || now(),
    config: normalizeConfig(stored.config || {}),
    assets,
    qa: stored.qa ?? null,
    filled: stored.filled ?? {},
    lastExport,
  };
}

/* Write the builder-owned part of a project (seed scripts and PUT). Returns the new updatedAt. */
export async function writeProject(project: Pick<Project, "slug" | "name" | "config"> & Partial<Project>): Promise<string> {
  const dir = projectDir(project.slug);
  return withLock(dir + "/project.json", async () => {
    const prev = await readJson<StoredProject | null>(path.join(dir, "project.json"), null);
    const updatedAt = now();
    const stored: StoredProject = {
      slug: project.slug,
      name: project.name ?? prev?.name ?? project.slug,
      createdAt: prev?.createdAt || project.createdAt || updatedAt,
      updatedAt,
      config: project.config,
      qa: project.qa !== undefined ? project.qa : prev?.qa ?? null,
      filled: project.filled !== undefined ? project.filled : prev?.filled ?? {},
    };
    await writeJsonAtomic(path.join(dir, "project.json"), stored);
    return updatedAt;
  });
}

/* PUT /api/projects/:slug: name, config and qa only. */
export async function updateProject(slug: string, body: any): Promise<{ updatedAt: string }> {
  const prev = await readStored(slug);
  if (!body || typeof body !== "object") throw new HttpError(400, "Expected a project object.");
  if (body.config !== undefined && (typeof body.config !== "object" || body.config === null || Array.isArray(body.config)))
    throw new HttpError(400, "config must be an object.");
  const updatedAt = await writeProject({
    slug,
    name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : prev.name,
    config: body.config ?? prev.config,
    qa: body.qa === undefined ? prev.qa : body.qa,
    filled: body.filled && typeof body.filled === "object" && !Array.isArray(body.filled) ? body.filled : prev.filled ?? {},
  });
  return { updatedAt };
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name).slice(0, 56).replace(/-+$/, "") || "project";
  await fs.promises.mkdir(PROJECTS_DIR, { recursive: true });
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await exists(path.join(PROJECTS_DIR, slug)))) return slug;
  }
}

/* Create a blank project (or one with the given config). */
export async function createProject(name: string, config?: Config): Promise<Project> {
  name = String(name || "").trim() || "Untitled project";
  const slug = await uniqueSlug(name);
  const dir = path.join(PROJECTS_DIR, slug);
  await fs.promises.mkdir(dir, { recursive: false });
  for (const sub of ["assets", "qr", "uploads"]) await fs.promises.mkdir(path.join(dir, sub), { recursive: true });
  const at = now();
  const stored: StoredProject = { slug, name, createdAt: at, updatedAt: at, config: config ?? blankConfig(name), qa: null };
  await writeJsonAtomic(path.join(dir, "project.json"), stored);
  await writeJsonAtomic(path.join(dir, "assets.json"), {});
  return readProject(slug);
}

/* Duplicate an existing project folder under a new name. */
export async function duplicateProject(fromSlug: string, name: string): Promise<Project> {
  const src = projectDir(fromSlug);
  const original = await readStored(fromSlug);
  name = String(name || "").trim() || `${original.name} copy`;
  const slug = await uniqueSlug(name);
  const dest = path.join(PROJECTS_DIR, slug);
  await fs.promises.cp(src, dest, { recursive: true, errorOnExist: true, force: false });
  await fs.promises.rm(path.join(dest, "export.json"), { force: true });
  const at = now();
  const stored: StoredProject = { ...original, slug, name, createdAt: at, updatedAt: at };
  await writeJsonAtomic(path.join(dest, "project.json"), stored);
  return readProject(slug);
}

/* POST /api/projects */
export async function createFromRequest(body: any): Promise<Project> {
  const name = typeof body?.name === "string" ? body.name : "";
  const from = body?.from;
  if (from === undefined || from === null || from === "" || from === "blank") return createProject(name);
  if (!isSlug(from)) throw new HttpError(400, `Can't duplicate “${from}”.`);
  return duplicateProject(from, name);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  let entries: fs.Dirent[] = [];
  try { entries = await fs.promises.readdir(PROJECTS_DIR, { withFileTypes: true }); } catch { return []; }
  const out: ProjectSummary[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".") || !isSlug(e.name)) continue;
    try {
      const stored = await readJson<StoredProject | null>(path.join(PROJECTS_DIR, e.name, "project.json"), null);
      if (!stored) continue;
      const c = normalizeConfig(stored.config || {});
      out.push({
        slug: e.name,
        name: stored.name || e.name,
        orgName: c.org.name,
        campaign: c.campaign.name,
        primary: c.brand.colors.primary,
        updatedAt: stored.updatedAt || stored.createdAt || "",
        stories: c.storySets.reduce((n, s) => n + s.stories.length, 0),
        pieces: c.mailer.pieces.length,
        logo: c.brand.logoColor,
      });
    } catch (err) {
      console.warn(`[instagive] skipping projects/${e.name}: ${(err as Error).message}`);
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteProject(slug: string): Promise<void> {
  const dir = projectDir(slug);
  if (!(await exists(path.join(dir, "project.json")))) throw new HttpError(404, `No project “${slug}”.`);
  const trash = path.join(PROJECTS_DIR, ".trash");
  await fs.promises.mkdir(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.promises.rename(dir, path.join(trash, `${slug}-${stamp}`));
}

/* ---------- assets.json ---------- */

/* Stat and probe a file inside the project and record it in assets.json. */
export async function registerAsset(slug: string, relPath: string, extra: Partial<AssetInfo> = {}): Promise<AssetInfo> {
  const abs = resolveInProject(slug, relPath);
  const rel = toRel(slug, abs);
  const st = await fs.promises.stat(abs).catch(() => null);
  if (!st || !st.isFile()) throw new HttpError(404, `No file “${rel}” in the project.`);
  const m = await measureAsset(abs);
  const info: AssetInfo = { path: rel, kind: m.kind, bytes: st.size, addedAt: now() };
  if (m.w) info.w = m.w;
  if (m.h) info.h = m.h;
  if (m.duration) info.duration = m.duration;
  Object.assign(info, extra, { path: rel, bytes: st.size });
  const file = path.join(projectDir(slug), "assets.json");
  await withLock(file, async () => {
    const all = await readJson<Record<string, AssetInfo>>(file, {});
    all[rel] = info;
    await writeJsonAtomic(file, all);
  });
  return info;
}

/* POST /api/projects/:slug/copy-files { from, paths }: bring another campaign's files (the client's logos, badges,
   card marks) into this one at the same paths, so a new appeal can reuse the client's brand. */
export async function copyFilesFrom(slug: string, body: any): Promise<{ assets: AssetInfo[] }> {
  const from = body?.from;
  if (!isSlug(from) || from === slug) throw new HttpError(400, `Can't copy files from “${from}”.`);
  await readStored(from);
  const paths: string[] = Array.isArray(body?.paths) ? body.paths.filter((p: unknown) => typeof p === "string").slice(0, 50) : [];
  const assets: AssetInfo[] = [];
  for (const rel of paths) {
    const src = resolveInProject(from, rel), dest = resolveInProject(slug, rel);
    const st = await fs.promises.stat(src).catch(() => null);
    if (!st?.isFile()) continue;
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(src, dest);
    assets.push(await registerAsset(slug, toRel(slug, dest)));
  }
  return { assets };
}

export async function writeExportInfo(slug: string, info: ExportInfo): Promise<void> {
  await writeJsonAtomic(path.join(projectDir(slug), "export.json"), info);
}
