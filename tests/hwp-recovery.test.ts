// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vitest";
import {
  beat, BEAT_EXPIRE_MS, BEAT_MS, type DraftEntry, type DraftRecord, type DraftStore, draftBanner, findDraft, forgetDraft,
  hasDraft, heldDraftIds, holdDraft, idbDraftStore, pruneDrafts, recordDraft,
} from "../src/office/hwp/edit/recovery";

const t = Date.UTC(2026, 11, 7, 1, 2, 3);
const DAY = 24 * 60 * 60 * 1000;
const e: DraftEntry = { draftId: "d1", path: "C:\\docs\\a.hwp", sha256: "sha-a", format: "hwp", time: t - 60_000 };
const record = (id: string, savedAt = t - 30_000): DraftRecord => ({
  id, fileName: "a.hwp", sourceFormat: "hwp", savedAt, byteLength: 3, data: new Uint8Array([1, 2, 3]).buffer,
});

/** The studio's drafts in memory: what get returns, and every delete asked for. */
function memoryStore(rows: Record<string, DraftRecord | (Omit<DraftRecord, "data"> & { data?: unknown; protection?: unknown })> = {}) {
  const deleted: string[] = [];
  const store: DraftStore = {
    get: async id => (rows[id] as DraftRecord | undefined) ?? null,
    delete: async id => { deleted.push(id); delete rows[id]; },
  };
  return { store, deleted, rows };
}

beforeEach(() => { localStorage.clear(); });

test("the beat runs every 5 seconds and a window that missed 15 seconds of it is gone", () => {
  expect(BEAT_MS).toBe(5000);
  expect(BEAT_EXPIRE_MS).toBe(15_000);
});

test("a recorded draft is found for its path, unless another window still beats for it", async () => {
  const { store } = memoryStore({ d1: record("d1") });
  recordDraft(localStorage, e);
  const found = await findDraft(localStorage, store, e.path, e.sha256, t);
  expect(found?.entry).toEqual(e);
  expect(found?.record).toEqual(record("d1"));
  expect(found?.changed).toBe(false);
  expect(hasDraft(localStorage, e.path)).toBe(true);
  expect(hasDraft(localStorage, "C:\\docs\\b.hwp")).toBe(false);
  expect(await findDraft(localStorage, store, "C:\\docs\\b.hwp", e.sha256, t)).toBeNull();

  beat(localStorage, e.draftId, t - 10_000);
  expect(await findDraft(localStorage, store, e.path, e.sha256, t)).toBeNull(); // another window is editing it
  beat(localStorage, e.draftId, t - 20_000);
  expect(await findDraft(localStorage, store, e.path, e.sha256, t)).not.toBeNull(); // that window is gone
});

/** A LockManager in memory: exclusive locks by name, with `ifAvailable` and `query`. */
function fakeLocks() {
  const held = new Map<string, () => void>();
  const locks = {
    request: async (name: string, _options: unknown, callback: (lock: unknown) => unknown) => {
      if (held.has(name)) return callback(null);
      const pending = callback({ name, mode: "exclusive" }) as Promise<void>;
      held.set(name, () => {});
      const result = pending.then(() => { held.delete(name); });
      return result;
    },
    query: async () => ({ held: [...held.keys()].map(name => ({ name, mode: "exclusive" })), pending: [] }),
  };
  return locks as unknown as LockManager;
}

test("a draft another window holds a lock on is not offered, whatever its beat", async () => {
  const { store } = memoryStore({ d1: record("d1") });
  recordDraft(localStorage, e);
  expect(await findDraft(localStorage, store, e.path, e.sha256, t, new Set(["d1"]))).toBeNull();
  expect(await findDraft(localStorage, store, e.path, e.sha256, t, new Set(["other"]))).not.toBeNull();
  expect(await findDraft(localStorage, store, e.path, e.sha256, t, new Set())).not.toBeNull();
});

test("holdDraft holds va.hwp.edit.v1:<id> until it is released, and heldDraftIds lists it", async () => {
  const locks = fakeLocks();
  const release = holdDraft("d1", locks);
  await vi.waitFor(async () => { expect([...await heldDraftIds(locks)]).toEqual(["d1"]); });
  expect((await locks.query()).held?.[0].name).toBe("va.hwp.edit.v1:d1");
  release();
  await vi.waitFor(async () => { expect((await heldDraftIds(locks)).size).toBe(0); });
  expect(() => release()).not.toThrow();
});

test("without Web Locks holding is a no-op and nothing reads as held", async () => {
  expect(() => holdDraft("d", undefined)()).not.toThrow();
  expect((await heldDraftIds(undefined)).size).toBe(0);
  const broken = {
    request: () => Promise.reject(new Error("no")),
    query: () => Promise.reject(new Error("no")),
  } as unknown as LockManager;
  const throwing = { request: () => { throw new Error("no"); }, query: () => { throw new Error("no"); } } as unknown as LockManager;
  for (const locks of [broken, throwing]) {
    expect(() => holdDraft("d", locks)()).not.toThrow();
    expect((await heldDraftIds(locks)).size).toBe(0);
  }
  await new Promise(r => setTimeout(r, 0));
});

test("a draft the studio no longer has, or a protected one, is not offered", async () => {
  recordDraft(localStorage, e);
  expect(await findDraft(localStorage, memoryStore().store, e.path, e.sha256, t)).toBeNull();
  const locked = memoryStore({ d1: { ...record("d1"), protection: {} } });
  expect(await findDraft(localStorage, locked.store, e.path, e.sha256, t)).toBeNull();
  const empty = memoryStore({ d1: { ...record("d1"), data: undefined } });
  expect(await findDraft(localStorage, empty.store, e.path, e.sha256, t)).toBeNull();
  const failing: DraftStore = { get: () => Promise.reject(new Error("no database")), delete: async () => {} };
  expect(await findDraft(localStorage, failing, e.path, e.sha256, t)).toBeNull();
});

test("a file that changed after the draft was made is marked", async () => {
  const { store } = memoryStore({ d1: record("d1") });
  recordDraft(localStorage, e);
  expect((await findDraft(localStorage, store, e.path, "other-sha", t))?.changed).toBe(true);
});

test("of two drafts for one file, the newer one is offered", async () => {
  const { store } = memoryStore({ d1: record("d1", t - 50_000), d2: record("d2", t - 40_000) });
  recordDraft(localStorage, e);
  recordDraft(localStorage, { ...e, draftId: "d2" });
  expect((await findDraft(localStorage, store, e.path, e.sha256, t))?.entry.draftId).toBe("d2");
});

test("entries that do not read back are skipped and pruned", async () => {
  localStorage.setItem("va.hwp.drafts.v1:x", "{not json");
  localStorage.setItem("va.hwp.drafts.v1:y", JSON.stringify({ ...e, draftId: "other" }));
  localStorage.setItem("va.hwp.drafts.v1:z", JSON.stringify({ ...e, draftId: "z", format: "hwp3" }));
  const { store, deleted } = memoryStore({ x: record("x"), y: record("y"), z: record("z") });
  expect(await findDraft(localStorage, store, e.path, e.sha256, t)).toBeNull();
  await pruneDrafts(localStorage, store, t);
  expect(localStorage.length).toBe(0);
  expect(deleted).toEqual([]);
});

test("forgetting a draft takes its entry and its beat", () => {
  recordDraft(localStorage, e);
  beat(localStorage, e.draftId, t);
  recordDraft(localStorage, { ...e, draftId: "d2" });
  forgetDraft(localStorage, e.draftId);
  expect(localStorage.getItem("va.hwp.drafts.v1:d1")).toBeNull();
  expect(localStorage.getItem("va.hwp.beat.v1:d1")).toBeNull();
  expect(localStorage.getItem("va.hwp.drafts.v1:d2")).not.toBeNull();
});

test("drafts not seen for 30 days go from the index and the studio's store", async () => {
  const { store, deleted } = memoryStore({ old: record("old"), recent: record("recent"), beating: record("beating") });
  recordDraft(localStorage, { ...e, draftId: "old", time: t - 31 * DAY });
  recordDraft(localStorage, { ...e, draftId: "recent", time: t - DAY });
  // Recorded long ago, but its window beat yesterday.
  recordDraft(localStorage, { ...e, draftId: "beating", time: t - 40 * DAY });
  beat(localStorage, "beating", t - DAY);
  await pruneDrafts(localStorage, store, t);
  expect(deleted).toEqual(["old"]);
  expect(localStorage.getItem("va.hwp.drafts.v1:old")).toBeNull();
  expect(localStorage.getItem("va.hwp.drafts.v1:recent")).not.toBeNull();
  expect(localStorage.getItem("va.hwp.drafts.v1:beating")).not.toBeNull();
});

/** An IDBFactory that answers `open` with an upgrade (no database yet) or with `db`. */
function fakeIdb(db: unknown | null) {
  const opened: unknown[][] = [];
  const abort = vi.fn();
  const factory = {
    open(...args: unknown[]) {
      opened.push(args);
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (db === null) {
          req.transaction = { abort };
          (req.onupgradeneeded as () => void)();
          // Aborting the upgrade fails the open: no database is left behind.
          (req.onerror as (e: Event) => void)(new Event("error", { cancelable: true }));
        } else {
          req.result = db;
          (req.onsuccess as () => void)();
        }
      });
      return req;
    },
  } as unknown as IDBFactory;
  return { factory, opened, abort };
}

/** A database holding the studio's "drafts" store, with transactions that complete at once. */
function fakeDb(rows: Record<string, unknown>, stores = ["drafts"]) {
  const closed = vi.fn();
  const db = {
    objectStoreNames: { contains: (n: string) => stores.includes(n) },
    close: closed,
    transaction(_name: string, _mode: string) {
      const tx: Record<string, unknown> = {
        objectStore: () => ({
          get: (id: string) => ({ result: rows[id] }),
          delete: (id: string) => { delete rows[id]; return { result: undefined }; },
        }),
      };
      queueMicrotask(() => (tx.oncomplete as () => void)());
      return tx;
    },
  };
  return { db, closed };
}

test("the studio's database is never made from here: an upgrade is aborted and nothing is found", async () => {
  const { factory, opened, abort } = fakeIdb(null);
  const store = idbDraftStore(factory);
  expect(await store.get("d1")).toBeNull();
  await expect(store.delete("d1")).resolves.toBeUndefined();
  expect(abort).toHaveBeenCalledTimes(2);
  expect(opened).toEqual([["rhwpStudioAutosave"], ["rhwpStudioAutosave"]]);
});

test("the studio's database is read and its drafts deleted, and let go after each", async () => {
  const rows: Record<string, unknown> = { d1: record("d1") };
  const { db, closed } = fakeDb(rows);
  const store = idbDraftStore(fakeIdb(db).factory);
  expect(await store.get("d1")).toEqual(record("d1"));
  expect(await store.get("d2")).toBeNull();
  await store.delete("d1");
  expect(rows).toEqual({});
  expect(closed).toHaveBeenCalledTimes(3);

  const other = fakeDb({ d1: record("d1") }, []);
  expect(await idbDraftStore(fakeIdb(other.db).factory).get("d1")).toBeNull();
  expect(other.closed).toHaveBeenCalled();
  expect(await idbDraftStore(undefined).get("d1")).toBeNull();
});

test("the banner says when the edits were made and offers 복구 and 버리기", async () => {
  const found = { entry: e, record: record("d1"), changed: true };
  const on = { recover: vi.fn(), discard: vi.fn() };
  const banner = draftBanner(found, on, at => `T${at}`);
  expect(banner.className).toBe("va-banner");
  expect(banner.dataset.kind).toBe("warning");
  expect(banner.textContent).toContain(`T${t - 30_000}`);
  expect(banner.textContent).toContain("저장하지 않은 편집 내용이 있습니다");
  expect(banner.textContent).toContain("그 뒤 파일이 바뀌었습니다.");
  const buttons = [...banner.querySelectorAll("button")];
  expect(buttons.map(b => b.textContent)).toEqual(["복구", "버리기"]);
  buttons[0].click();
  expect(on.recover).toHaveBeenCalledTimes(1);
  buttons[1].click();
  expect(on.discard).toHaveBeenCalledTimes(1);
  const same = draftBanner({ ...found, changed: false }, on, () => "T");
  expect(same.textContent).not.toContain("바뀌었습니다");
});
