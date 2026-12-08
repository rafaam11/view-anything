// Drafts edit mode left unsaved. The studio keeps its autosave drafts in its own IndexedDB store
// (same origin, so the app reads it too); the app keeps an index in localStorage that ties each
// draft to the file it was made from. A window editing a document beats for its drafts every
// BEAT_MS, so another window does not offer a draft that is still being edited. Only the read view
// (viewer.ts) and edit mode use this; it loads no engine.
import { textButton } from "../../../ui/icons";
import { HWP_DRAFT_FOUND, HWP_RECOVER } from "../../../ui/strings";

/** A row of the studio's "drafts" store. */
export interface DraftRecord { id: string; fileName: string; sourceFormat: string; savedAt: number; byteLength: number; data: ArrayBuffer; dirtyReason?: string; protection?: unknown }
export interface DraftStore { get(id: string): Promise<DraftRecord | null>; delete(id: string): Promise<void> }
/** The app's note of a draft: the file it was made from, and that file's hash at the time. */
export interface DraftEntry { draftId: string; path: string; sha256: string; format: "hwp" | "hwpx"; time: number }
/** A draft to offer: `changed` when the file is no longer what the draft was made from. */
export interface FoundDraft { entry: DraftEntry; record: DraftRecord; changed: boolean }

export const BEAT_MS = 5000, BEAT_EXPIRE_MS = 15000;
const ENTRY = "va.hwp.drafts.v1:";
const BEAT = "va.hwp.beat.v1:";
/** Drafts not seen for this long are dropped. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const DB = "rhwpStudioAutosave";
const STORE = "drafts";

/**
 * The studio's draft store. The database is the studio's to make: when it is not there yet, nothing
 * is made here (the upgrade is aborted) and every draft reads as missing.
 */
export function idbDraftStore(factory: IDBFactory | undefined = globalThis.indexedDB): DraftStore {
  const open = () => new Promise<IDBDatabase | null>(resolve => {
    if (!factory) { resolve(null); return; }
    let req: IDBOpenDBRequest;
    try {
      req = factory.open(DB);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => { req.transaction?.abort(); };
    req.onerror = e => { e.preventDefault(); resolve(null); };
    req.onsuccess = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(STORE)) resolve(db);
      else { db.close(); resolve(null); }
    };
  });
  /** `work`'s result once its transaction completes; null without the database. */
  async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
    const db = await open();
    if (!db) return null;
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error ?? new Error("draft store failed"));
        tx.onabort = () => reject(tx.error ?? new Error("draft store aborted"));
      });
    } finally {
      db.close();
    }
  }
  return {
    get: async id => (await run("readonly", s => s.get(id) as IDBRequest<DraftRecord | undefined>)) ?? null,
    delete: async id => { await run("readwrite", s => s.delete(id)); },
  };
}

export function recordDraft(s: Storage, e: DraftEntry): void {
  s.setItem(ENTRY + e.draftId, JSON.stringify(e));
}

export function forgetDraft(s: Storage, draftId: string): void {
  s.removeItem(ENTRY + draftId);
  s.removeItem(BEAT + draftId);
}

export function beat(s: Storage, draftId: string, now: number): void {
  s.setItem(BEAT + draftId, String(now));
}

/** The entry stored under `id`, or null when it does not read back as one. */
function readEntry(id: string, raw: string | null): DraftEntry | null {
  try {
    const v = JSON.parse(raw ?? "") as Partial<DraftEntry> | null;
    if (!v || typeof v !== "object" || v.draftId !== id || typeof v.path !== "string" || typeof v.sha256 !== "string") return null;
    if ((v.format !== "hwp" && v.format !== "hwpx") || typeof v.time !== "number" || !Number.isFinite(v.time)) return null;
    return { draftId: id, path: v.path, sha256: v.sha256, format: v.format, time: v.time };
  } catch {
    return null;
  }
}

/** Every entry in `s`: those that read back, and the ids of those that do not. */
function entries(s: Storage): { good: DraftEntry[]; bad: string[] } {
  const ids: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const key = s.key(i);
    if (key?.startsWith(ENTRY)) ids.push(key.slice(ENTRY.length));
  }
  const good: DraftEntry[] = [];
  const bad: string[] = [];
  for (const id of ids) {
    const e = readEntry(id, s.getItem(ENTRY + id));
    if (e) good.push(e); else bad.push(id);
  }
  return { good, bad };
}

/** The last beat for `id`, or null. */
function lastBeat(s: Storage, id: string): number | null {
  const raw = s.getItem(BEAT + id);
  const at = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(at) ? at : null;
}

/** A window beat for `id` within BEAT_EXPIRE_MS: the draft is being edited. */
function live(s: Storage, id: string, now: number): boolean {
  const at = lastBeat(s, id);
  return at !== null && Math.abs(now - at) < BEAT_EXPIRE_MS;
}

/** The index has a draft of `path` (it may still be live or gone from the store). */
export function hasDraft(s: Storage, path: string): boolean {
  return entries(s).good.some(e => e.path === path);
}

function usable(r: DraftRecord | null): r is DraftRecord {
  return r !== null && r.protection == null && r.data instanceof ArrayBuffer && Number.isFinite(r.savedAt);
}

const EDIT_LOCK = "va.hwp.edit.v1:";

/**
 * Holds a Web Lock on a draft while a window edits it. A hidden window's timer may run too slowly
 * to beat within BEAT_EXPIRE_MS, but its lock stays; the draft is not offered while it is held.
 * Returns the release, which may be called twice. Without Web Locks nothing is held.
 */
export function holdDraft(draftId: string, locks: LockManager | undefined = globalThis.navigator?.locks): () => void {
  let release = () => {};
  let released = false;
  try {
    // A release before the request is answered must not leave the lock held for good.
    locks?.request(EDIT_LOCK + draftId, { ifAvailable: true }, lock => lock && !released ? new Promise<void>(r => { release = r; }) : undefined)
      .catch(() => {});
  } catch {
    // No lock: only the beat tells the draft is being edited.
  }
  return () => { released = true; release(); };
}

/** The ids of the drafts some window holds with `holdDraft`; none without Web Locks. */
export async function heldDraftIds(locks: LockManager | undefined = globalThis.navigator?.locks): Promise<ReadonlySet<string>> {
  try {
    const { held } = await locks?.query() ?? {};
    return new Set((held ?? []).flatMap(l => l.name?.startsWith(EDIT_LOCK) ? [l.name.slice(EDIT_LOCK.length)] : []));
  } catch {
    return new Set();
  }
}

/** The newest draft of `path` no window is editing (by beat or by lock), with data to load; null when there is none. */
export async function findDraft(s: Storage, store: DraftStore, path: string, currentSha: string, now: number, held: ReadonlySet<string> = new Set()): Promise<FoundDraft | null> {
  let best: FoundDraft | null = null;
  for (const entry of entries(s).good) {
    if (entry.path !== path || held.has(entry.draftId) || live(s, entry.draftId, now)) continue;
    const record = await store.get(entry.draftId).catch(() => null);
    if (!usable(record)) continue;
    if (!best || record.savedAt > best.record.savedAt) best = { entry, record, changed: entry.sha256 !== currentSha };
  }
  return best;
}

/** Drops entries that do not read back, and drafts not recorded or beaten for 30 days. */
export async function pruneDrafts(s: Storage, store: DraftStore, now: number): Promise<void> {
  const { good, bad } = entries(s);
  for (const id of bad) forgetDraft(s, id);
  for (const e of good) {
    if (now - Math.max(e.time, lastBeat(s, e.draftId) ?? 0) <= KEEP_MS) continue;
    forgetDraft(s, e.draftId);
    await store.delete(e.draftId).catch(() => {});
  }
}

/** When a draft was saved, as local "YYYY-MM-DD HH:mm". */
export function draftTime(savedAt: number): string {
  const d = new Date(savedAt);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The read view's notice of a draft, with 복구 and 버리기. */
export function draftBanner(found: FoundDraft, on: { recover(): void; discard(): void }, formatTime: (savedAt: number) => string = draftTime): HTMLElement {
  const banner = document.createElement("div");
  banner.className = "va-banner"; banner.dataset.kind = "warning";
  banner.setAttribute("role", "status");
  const text = document.createElement("span");
  Object.assign(text.style, { flex: "1", alignSelf: "center" });
  text.textContent = HWP_DRAFT_FOUND(formatTime(found.record.savedAt), found.changed);
  const recover = textButton(HWP_RECOVER, "primary");
  recover.addEventListener("click", () => on.recover());
  const discard = textButton("버리기");
  discard.addEventListener("click", () => on.discard());
  banner.append(text, recover, discard);
  return banner;
}
