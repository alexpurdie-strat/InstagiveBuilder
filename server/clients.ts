/* Saved clients: clients/<slug>/client.json plus the files it points at (logos, badges). Saved from a campaign
   once, used by every later campaign for that client. The folder is local and gitignored, like projects/. */
import fs from "node:fs";
import path from "node:path";
import type { ClientSummary, UseClientResult } from "../shared/api.ts";
import { clientFileRefs, copyClientParts } from "../shared/client.ts";
import { slugify } from "../shared/rich.ts";
import { blankConfig, normalizeConfig, type AssetInfo, type Config } from "../shared/schema.ts";
import { ROOT } from "./render.ts";
import { HttpError, exists, isSlug, readJson, readProject, registerAsset, resolveInProject, toRel, withLock, writeJsonAtomic } from "./projects.ts";
import { isInside } from "./static.ts";

export const CLIENTS_DIR = path.join(ROOT, "clients");
interface StoredClient { name: string; savedAt: string; from: string; config: Config }

export function clientDir(slug: string): string {
  if (!isSlug(slug)) throw new HttpError(404, `No saved client “${slug}”.`);
  return path.join(CLIENTS_DIR, slug);
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

async function readClient(slug: string): Promise<StoredClient> {
  const c = await readJson<StoredClient | null>(path.join(clientDir(slug), "client.json"), null);
  if (!c) throw new HttpError(404, `No saved client “${slug}”.`);
  return { ...c, config: normalizeConfig(c.config || {}) };
}
const summary = (slug: string, c: StoredClient): ClientSummary => ({
  slug, name: c.name, shortName: c.config.org.shortName, primary: c.config.brand.colors.primary,
  logo: c.config.brand.logoColor, savedAt: c.savedAt, from: c.from,
});

export async function listClients(): Promise<ClientSummary[]> {
  let entries: fs.Dirent[] = [];
  try { entries = await fs.promises.readdir(CLIENTS_DIR, { withFileTypes: true }); } catch { return []; }
  const out: ClientSummary[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".") || !isSlug(e.name)) continue;
    try { out.push(summary(e.name, await readClient(e.name))); }
    catch (err) { console.warn(`[instagive] skipping clients/${e.name}: ${(err as Error).message}`); }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/* POST /api/clients { from: <campaign slug> }: keep that campaign's client parts. Saving the same client again
   replaces it; the earlier version moves to clients/.trash. */
export async function saveClient(body: any): Promise<ClientSummary> {
  if (!isSlug(body?.from)) throw new HttpError(400, "Which campaign is the client saved from?");
  const p = await readProject(body.from);
  const name = p.config.org.name.trim();
  if (!name || /\[[^\]]*\]/.test(name)) throw new HttpError(400, "Give the client a name first.");
  const slug = slugify(name);
  if (!isSlug(slug)) throw new HttpError(400, `“${name}” can’t be used as a folder name.`);
  return withLock(`client:${slug}`, async () => {
    const config = blankConfig(name);
    copyClientParts(config, p.config);
    const tmp = path.join(CLIENTS_DIR, `.tmp-${slug}-${stamp()}`);
    await fs.promises.mkdir(tmp, { recursive: true });
    try {
      for (const rel of clientFileRefs(config)) {
        const src = resolveInProject(body.from, rel);
        if (!(await fs.promises.stat(src).catch(() => null))?.isFile()) continue;
        const dest = path.join(tmp, rel);
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        await fs.promises.copyFile(src, dest);
      }
      const stored: StoredClient = { name, savedAt: new Date().toISOString(), from: p.name, config };
      await writeJsonAtomic(path.join(tmp, "client.json"), stored);
      const dir = clientDir(slug);
      if (await exists(dir)) {
        await fs.promises.mkdir(path.join(CLIENTS_DIR, ".trash"), { recursive: true });
        await fs.promises.rename(dir, path.join(CLIENTS_DIR, ".trash", `${slug}-${stamp()}`));
      }
      await fs.promises.rename(tmp, dir);
      return summary(slug, stored);
    } catch (e) {
      await fs.promises.rm(tmp, { recursive: true, force: true });
      throw e;
    }
  });
}

/* POST /api/projects/:slug/use-client { client }: copy the saved client's files into the campaign and hand back
   its parts, for the builder to lay over the campaign. */
export async function useClient(slug: string, body: any): Promise<UseClientResult> {
  if (!isSlug(body?.client)) throw new HttpError(400, "Which saved client?");
  const c = await readClient(body.client);
  const from = clientDir(body.client);
  const assets: AssetInfo[] = [];
  for (const rel of clientFileRefs(c.config)) {
    const src = path.resolve(from, rel);
    if (!isInside(from, src) || !(await fs.promises.stat(src).catch(() => null))?.isFile()) continue;
    const dest = resolveInProject(slug, rel);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(src, dest);
    assets.push(await registerAsset(slug, toRel(slug, dest)));
  }
  return { name: c.name, config: c.config, assets };
}

export async function deleteClient(slug: string): Promise<void> {
  const dir = clientDir(slug);
  if (!(await exists(path.join(dir, "client.json")))) throw new HttpError(404, `No saved client “${slug}”.`);
  await fs.promises.mkdir(path.join(CLIENTS_DIR, ".trash"), { recursive: true });
  await fs.promises.rename(dir, path.join(CLIENTS_DIR, ".trash", `${slug}-${stamp()}`));
}
