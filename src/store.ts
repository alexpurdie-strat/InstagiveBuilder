/* Project state: one mutable-by-recipe document with autosave and undo/redo. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { EnvInfo } from "../shared/api.ts";
import type { Project, StepId } from "../shared/schema.ts";
import { validate, type Issue } from "../shared/validate.ts";
import { api } from "./api.ts";

export type SaveState = "idle" | "saving" | "saved" | "error";
export type Recipe = (draft: Project) => void;

export function useProjectStore(slug: string) {
  const ref = useRef<Project | null>(null);
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);
  const lastKey = useRef({ key: "", t: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [, force] = useState(0);
  const [save, setSave] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);

  const pending = useRef(false);
  const persist = useCallback((p: Project) => {
    clearTimeout(timer.current);
    pending.current = true;
    setSave("saving");
    timer.current = setTimeout(() => {
      pending.current = false;
      api.save(p).then(() => setSave("saved")).catch((e) => { setSave("error"); setError(e.message); });
    }, 450);
  }, []);

  useEffect(() => {
    ref.current = null; past.current = []; future.current = []; force((x) => x + 1);
    api.get(slug).then((p) => { ref.current = p; force((x) => x + 1); }).catch((e) => setError(e.message));
  }, [slug]);

  /* key coalesces rapid edits to one field into a single undo step */
  const update = useCallback((recipe: Recipe, key = "") => {
    const prev = ref.current;
    if (!prev) return;
    const next = structuredClone(prev);
    recipe(next);
    const now = Date.now();
    if (!(key && key === lastKey.current.key && now - lastKey.current.t < 900)) {
      past.current.push(prev);
      if (past.current.length > 150) past.current.shift();
    }
    lastKey.current = { key, t: now };
    future.current = [];
    ref.current = next;
    force((x) => x + 1);
    persist(next);
  }, [persist]);

  /* Server results (assets) and fit checks that shouldn't create an undo step; `save` also persists. "silent"
     persists without the Saving… label, for work the builder did by itself after the person's edit was saved. */
  const patchQuiet = useCallback((recipe: Recipe, save: boolean | "silent" = false) => {
    const prev = ref.current; if (!prev) return;
    const next = structuredClone(prev); recipe(next); ref.current = next; force((x) => x + 1);
    /* a save already on its way holds an older copy, so it is replaced and not raced */
    if (save === "silent" && !pending.current) api.save(next).catch(() => {});
    else if (save) persist(next);
  }, [persist]);

  const undo = useCallback(() => {
    const p = past.current.pop(); if (!p || !ref.current) return;
    future.current.push(ref.current); ref.current = p; lastKey.current = { key: "", t: 0 }; force((x) => x + 1); persist(p);
  }, [persist]);
  const redo = useCallback(() => {
    const p = future.current.pop(); if (!p || !ref.current) return;
    past.current.push(ref.current); ref.current = p; force((x) => x + 1); persist(p);
  }, [persist]);

  return {
    project: ref.current, update, patchQuiet, undo, redo,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
    save, error,
  };
}

export interface EditorCtx {
  project: Project;
  slug: string;
  update: (r: Recipe, key?: string) => void;
  patchQuiet: (r: Recipe, save?: boolean | "silent") => void;
  issues: Issue[];
  /* The fit check is measuring the campaign as it is now; what the checklist shows is from the run before */
  fitBusy: boolean;
  env: EnvInfo | null;
  step: StepId;
  /* Go to a step. `quiet` is for the editor itself: the person is already working in that part of the page,
     so the address and the preview follow without scrolling or adding a Back step. */
  select: (s: StepId, quiet?: boolean) => void;
  toast: (msg: string) => void;
  autofill: (tab?: "website" | "mailer" | "stories", url?: string) => void;
  /* Go to the field that holds this value (a config path) and point at it: what a click in the preview does */
  reveal: (path: string) => void;
}
/* The step of the last quiet move, for the editor to skip its scroll once */
export const nav: { quiet: StepId | null } = { quiet: null };
export const Ctx = createContext<EditorCtx | null>(null);
export function useEd(): EditorCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("No editor context");
  return c;
}
export function useIssues(project: Project | null) {
  return useMemo(() => (project ? validate(project) : []), [project]);
}

/* Read/write a value at a dotted path inside the config */
export function getIn(obj: any, path: string): any {
  return path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
}
export function setIn(obj: any, path: string, value: any) {
  const ks = path.split(".");
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
  o[ks[ks.length - 1]] = value;
}
