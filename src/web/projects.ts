/* Campaigns, their files and saved clients, kept in the browser (see vfs.ts). The same rules as server/projects.ts
   and server/clients.ts, on the same layout. Two things differ: a deleted campaign is gone, since there is no
   folder to fish it back out of, and saving a client again replaces the earlier copy. */
import type { ClientSummary, ProjectSummary, UseClientResult } from "../../shared/api.ts";
import { clientFileRefs, copyClientParts } from "../../shared/client.ts";
import { HttpError, assetKind, cleanRel, extOf, isSlug, sanitizeName, stemOf, uploadDir } from "../../shared/files.ts";
import { renderPageFrom } from "../../shared/render.ts";
import { slugify } from "../../shared/rich.ts";
import { blankConfig, normalizeConfig } from "../../shared/schema.ts";
import type { AssetInfo, Config, ExportInfo, FilledMarks, Project, QaRun } from "../../shared/schema.ts";
import runtimeCss from "../../runtime/instagive.css?raw";
import runtimeJs from "../../runtime/instagive.js?raw";
import { measure } from "./media.ts";
import { vfs } from "./vfs.ts";

export const BASE = import.meta.env.BASE_URL;
export const RUNTIME = { css: runtimeCss, js: runtimeJs };

export function projectDir(slug: string): string {
  if (!isSlug(slug)) throw new HttpError(404, `No project “${slug}”.`);
  return `projects/${slug}`;
}
/* "assets/videos/x.mp4" -> its place in storage */
export const inProject = (slug: string, rel: unknown) => `${projectDir(slug)}/${cleanRel(rel)}`;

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
  const p = await vfs.json<StoredProject | null>(`${projectDir(slug)}/project.json`, null);
  if (!p) throw new HttpError(404, `No project “${slug}”.`);
  return p;
}
export const projectExists = (slug: string) => vfs.has(`${projectDir(slug)}/project.json`);

/* The page the preview frame loads: the service worker serves this file at preview/<slug> */
async function writePreview(slug: string, config: Config) {
  const html = renderPageFrom(RUNTIME, normalizeConfig(config || {}), {
    assetBase: `${BASE}files/${slug}/`, runtimeBase: `${BASE}runtime/assets/`, preview: true,
  });
  await vfs.put(`${projectDir(slug)}/.preview.html`, html, "text/html; charset=utf-8");
}

export async function readProject(slug: string): Promise<Project> {
  const dir = projectDir(slug);
  const stored = await readStored(slug);
  const config = normalizeConfig(stored.config || {});
  await writePreview(slug, config);
  return {
    slug,
    name: stored.name || slug,
    createdAt: stored.createdAt || now(),
    updatedAt: stored.updatedAt || stored.createdAt || now(),
    config,
    assets: await vfs.json<Record<string, AssetInfo>>(`${dir}/assets.json`, {}),
    qa: stored.qa ?? null,
    filled: stored.filled ?? {},
    lastExport: await vfs.json<ExportInfo | null>(`${dir}/export.json`, null),
  };
}

/* PUT: name, config, qa and the autofill marks */
export async function updateProject(p: Project): Promise<{ updatedAt: string }> {
  const dir = projectDir(p.slug);
  return withLock(`${dir}/project.json`, async () => {
    const prev = await readStored(p.slug);
    if (p.config !== undefined && (typeof p.config !== "object" || p.config === null || Array.isArray(p.config))) throw new HttpError(400, "config must be an object.");
    const updatedAt = now();
    const stored: StoredProject = {
      slug: p.slug,
      name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : prev.name,
      createdAt: prev.createdAt || updatedAt,
      updatedAt,
      config: p.config ?? prev.config,
      qa: p.qa === undefined ? prev.qa : p.qa,
      filled: p.filled && typeof p.filled === "object" && !Array.isArray(p.filled) ? p.filled : prev.filled ?? {},
    };
    await vfs.putJson(`${dir}/project.json`, stored);
    await writePreview(p.slug, stored.config);
    return { updatedAt };
  });
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name).slice(0, 56).replace(/-+$/, "") || "project";
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (isSlug(slug) && !(await projectExists(slug))) return slug;
    if (n > 500) throw new HttpError(400, `“${name}” can’t be used as a campaign name.`);
  }
}

export function createProject(req: { name?: string; from?: string }): Promise<Project> {
  return withLock("projects", async () => {
    const from = req?.from;
    const at = now();
    if (from === undefined || from === null || from === "" || from === "blank") {
      const name = String(req?.name || "").trim() || "Untitled project";
      const slug = await uniqueSlug(name);
      await vfs.putJson(`projects/${slug}/assets.json`, {});
      await vfs.putJson(`projects/${slug}/project.json`, { slug, name, createdAt: at, updatedAt: at, config: blankConfig(name), qa: null } satisfies StoredProject);
      return readProject(slug);
    }
    if (!isSlug(from)) throw new HttpError(400, `Can't duplicate “${from}”.`);
    const original = await readStored(from);
    const name = String(req?.name || "").trim() || `${original.name} copy`;
    const slug = await uniqueSlug(name);
    await vfs.copy(`projects/${from}`, `projects/${slug}`);
    await vfs.remove(`projects/${slug}/export.json`);
    await vfs.putJson(`projects/${slug}/project.json`, { ...original, slug, name, createdAt: at, updatedAt: at } satisfies StoredProject);
    return readProject(slug);
  });
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const out: ProjectSummary[] = [];
  for (const slug of await vfs.dirs("projects")) {
    if (slug.startsWith(".") || !isSlug(slug)) continue;
    try {
      const stored = await vfs.json<StoredProject | null>(`projects/${slug}/project.json`, null);
      if (!stored) continue;
      const c = normalizeConfig(stored.config || {});
      out.push({
        slug, name: stored.name || slug, orgName: c.org.name, campaign: c.campaign.name, primary: c.brand.colors.primary,
        updatedAt: stored.updatedAt || stored.createdAt || "",
        stories: c.storySets.reduce((n, s) => n + s.stories.length, 0),
        pieces: c.mailer.pieces.length,
        logo: c.brand.logoColor,
      });
    } catch (err) {
      console.warn(`[instagive] skipping projects/${slug}: ${(err as Error).message}`);
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/* Gone for good, with its export: there is nowhere to restore it from */
export async function deleteProject(slug: string): Promise<void> {
  if (!(await projectExists(slug))) throw new HttpError(404, `No project “${slug}”.`);
  await vfs.remove(projectDir(slug));
  await vfs.remove(`exports/${slug}`);
}

/* ---------- assets.json ---------- */

export async function knownAsset(slug: string, rel: string): Promise<AssetInfo | null> {
  return (await vfs.json<Record<string, AssetInfo>>(`${projectDir(slug)}/assets.json`, {}))[rel] ?? null;
}

/* Measure a stored file and record it in assets.json */
export async function registerAsset(slug: string, relPath: string, extra: Partial<AssetInfo> = {}): Promise<AssetInfo> {
  const rel = cleanRel(relPath);
  const blob = await vfs.blob(inProject(slug, rel));
  if (!blob) throw new HttpError(404, `No file “${rel}” in the project.`);
  const m = await measure(rel, blob);
  const info: AssetInfo = { path: rel, kind: m.kind, bytes: blob.size, addedAt: now() };
  if (m.w) info.w = m.w;
  if (m.h) info.h = m.h;
  if (m.duration) info.duration = m.duration;
  Object.assign(info, extra, { path: rel, bytes: blob.size });
  const file = `${projectDir(slug)}/assets.json`;
  await withLock(file, async () => {
    const all = await vfs.json<Record<string, AssetInfo>>(file, {});
    all[rel] = info;
    await vfs.putJson(file, all);
  });
  return info;
}

/* Store a blob in the project and record it */
export async function writeAsset(slug: string, rel: string, data: Blob, extra: Partial<AssetInfo> = {}): Promise<AssetInfo> {
  await vfs.put(inProject(slug, rel), data);
  return registerAsset(slug, rel, extra);
}

/* A dropped file: the first free name (name, name-2, name-3, …) in the folder for its kind. Never overwrites. */
export async function upload(slug: string, file: File, dir?: string, onProgress?: (f: number) => void): Promise<{ asset: AssetInfo }> {
  if (!(await projectExists(slug))) throw new HttpError(404, `No project “${slug}”.`);
  if (!file.size) throw new HttpError(400, "The upload was empty.");
  const name = sanitizeName(file.name);
  const relDir = uploadDir(dir, assetKind(name));
  const rel = await withLock(`upload:${slug}/${relDir}`, async () => {
    const ext = extOf(name), stem = stemOf(name);
    for (let n = 1; n < 10000; n++) {
      const r = `${relDir}/${n === 1 ? name : `${stem}-${n}${ext}`}`;
      if (await vfs.has(inProject(slug, r))) continue;
      await vfs.put(inProject(slug, r), file);
      return r;
    }
    throw new Error("No free file name.");
  });
  onProgress?.(1);
  return { asset: await registerAsset(slug, rel, { original: file.name || name }) };
}

/* Another campaign's files (the client's logos, badges, card marks), at the same paths */
export async function copyFilesFrom(slug: string, body: { from: string; paths: string[] }): Promise<{ assets: AssetInfo[] }> {
  const from = body?.from;
  if (!isSlug(from) || from === slug) throw new HttpError(400, `Can't copy files from “${from}”.`);
  await readStored(from);
  const paths = (Array.isArray(body?.paths) ? body.paths : []).filter((p) => typeof p === "string").slice(0, 50);
  const assets: AssetInfo[] = [];
  for (const rel of paths) {
    const blob = await vfs.blob(inProject(from, rel));
    if (!blob) continue;
    assets.push(await writeAsset(slug, cleanRel(rel), blob));
  }
  return { assets };
}

export const writeExportInfo = (slug: string, info: ExportInfo) => vfs.putJson(`${projectDir(slug)}/export.json`, info);

/* ---------- saved clients ---------- */

interface StoredClient { name: string; savedAt: string; from: string; config: Config }

function clientDir(slug: string): string {
  if (!isSlug(slug)) throw new HttpError(404, `No saved client “${slug}”.`);
  return `clients/${slug}`;
}
async function readClient(slug: string): Promise<StoredClient> {
  const c = await vfs.json<StoredClient | null>(`${clientDir(slug)}/client.json`, null);
  if (!c) throw new HttpError(404, `No saved client “${slug}”.`);
  return { ...c, config: normalizeConfig(c.config || {}) };
}
const summary = (slug: string, c: StoredClient): ClientSummary => ({
  slug, name: c.name, shortName: c.config.org.shortName, primary: c.config.brand.colors.primary,
  logo: c.config.brand.logoColor, savedAt: c.savedAt, from: c.from,
});

export async function listClients(): Promise<ClientSummary[]> {
  const out: ClientSummary[] = [];
  for (const slug of await vfs.dirs("clients")) {
    if (slug.startsWith(".") || !isSlug(slug)) continue;
    try { out.push(summary(slug, await readClient(slug))); }
    catch (err) { console.warn(`[instagive] skipping clients/${slug}: ${(err as Error).message}`); }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveClient(from: string): Promise<ClientSummary> {
  if (!isSlug(from)) throw new HttpError(400, "Which campaign is the client saved from?");
  const p = await readProject(from);
  const name = p.config.org.name.trim();
  if (!name || /\[[^\]]*\]/.test(name)) throw new HttpError(400, "Give the client a name first.");
  const slug = slugify(name);
  if (!isSlug(slug)) throw new HttpError(400, `“${name}” can’t be used as a folder name.`);
  return withLock(`client:${slug}`, async () => {
    const config = blankConfig(name);
    copyClientParts(config, p.config);
    const files: [string, Blob][] = [];
    for (const rel of clientFileRefs(config)) {
      const blob = await vfs.blob(inProject(from, rel));
      if (blob) files.push([rel, blob]);
    }
    const stored: StoredClient = { name, savedAt: now(), from: p.name, config };
    await vfs.remove(clientDir(slug));
    for (const [rel, blob] of files) await vfs.put(`${clientDir(slug)}/${rel}`, blob);
    await vfs.putJson(`${clientDir(slug)}/client.json`, stored);
    return summary(slug, stored);
  });
}

export async function useClient(slug: string, client: string): Promise<UseClientResult> {
  if (!isSlug(client)) throw new HttpError(400, "Which saved client?");
  const c = await readClient(client);
  const assets: AssetInfo[] = [];
  for (const rel of clientFileRefs(c.config)) {
    const blob = await vfs.blob(`${clientDir(client)}/${rel}`);
    if (blob) assets.push(await writeAsset(slug, cleanRel(rel), blob));
  }
  return { name: c.name, config: c.config, assets };
}

export async function deleteClient(slug: string): Promise<void> {
  if (!(await vfs.has(`${clientDir(slug)}/client.json`))) throw new HttpError(404, `No saved client “${slug}”.`);
  await vfs.remove(clientDir(slug));
}
