import { expect, test, vi } from "vitest";
import { Preloader, type Stamp } from "../src/image/preload";

/** Reads that finish when the test says so, with a per-file stamp that tests can change. */
function setup() {
  const stamps = new Map<string, Stamp>(), pending = new Map<string, () => void>(), reads: string[] = [], released: string[] = [];
  const failing = new Set<string>();
  const loader = new Preloader<string>({
    read: path => { reads.push(path); const stamp = stamps.get(path) ?? { len: 1, modified_ms: 1 };
      return new Promise((resolve, reject) => { pending.set(path, () => failing.has(path) ? reject(new Error("unreadable")) : resolve({ value: `data:${path}`, stamp })); }); },
    stat: async path => stamps.get(path) ?? { len: 1, modified_ms: 1 },
    release: value => { released.push(value); },
  });
  const finish = async (path: string) => { pending.get(path)!(); pending.delete(path); await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); };
  return { loader, stamps, reads, released, finish, failing, pending };
}

test("reads the wanted files one at a time, in order", async () => {
  const t = setup(); t.loader.want(["next", "prev"]);
  expect(t.reads).toEqual(["next"]);
  await t.finish("next"); expect(t.reads).toEqual(["next", "prev"]);
  await t.finish("prev"); expect(t.reads).toEqual(["next", "prev"]);
});

test("take hands over a finished read once, without reading again", async () => {
  const t = setup(); t.loader.want(["next"]); await t.finish("next");
  expect(await t.loader.take("next")).toBe("data:next");
  expect(await t.loader.take("next")).toBeNull();
  expect(t.reads).toEqual(["next"]); expect(t.released).toEqual([]);
});

test("take waits for a read that is still running and does not start a second one", async () => {
  const t = setup(); t.loader.want(["next"]);
  const taken = t.loader.take("next"); await t.finish("next");
  expect(await taken).toBe("data:next"); expect(t.reads).toEqual(["next"]);
});

test("a file changed since it was read is discarded and released", async () => {
  const t = setup(); t.loader.want(["next"]); await t.finish("next");
  t.stamps.set("next", { len: 1, modified_ms: 2 });
  expect(await t.loader.take("next")).toBeNull(); expect(t.released).toEqual(["data:next"]);
  t.stamps.set("other", { len: 5, modified_ms: null }); t.loader.want(["other"]); await t.finish("other");
  expect(await t.loader.take("other")).toBe("data:other");
});

test("a taken file is not read again while it stays in the list", async () => {
  const t = setup(); t.loader.want(["a", "b"]); await t.finish("a");
  expect(await t.loader.take("a")).toBe("data:a"); await t.finish("b");
  expect(t.reads).toEqual(["a", "b"]);
});

test("files that leave the list are released, also when their read finishes later", async () => {
  const t = setup(); t.loader.want(["a", "b"]); await t.finish("a");
  t.loader.want(["c"]); expect(t.released).toEqual(["data:a"]);
  await t.finish("b"); expect(t.released).toEqual(["data:a", "data:b"]);
  expect(await t.loader.take("b")).toBeNull();
});

test("a failed read is forgotten quietly, not retried, and take reports none", async () => {
  const t = setup(); t.failing.add("bad"); t.loader.want(["bad", "good"]); await t.finish("bad");
  expect(t.reads).toEqual(["bad", "good"]); await t.finish("good");
  expect(await t.loader.take("bad")).toBeNull(); expect(await t.loader.take("good")).toBe("data:good");
  expect(t.reads).toEqual(["bad", "good"]);
});

test("a stat failure on take discards the copy", async () => {
  const stat = vi.fn(async () => { throw new Error("gone"); }), release = vi.fn();
  const loader = new Preloader<string>({ read: async () => ({ value: "x", stamp: { len: 1, modified_ms: 1 } }), stat, release });
  loader.want(["a"]); await new Promise(r => setTimeout(r, 0));
  expect(await loader.take("a")).toBeNull(); expect(release).toHaveBeenCalledWith("x");
});

test("clear releases finished and running reads", async () => {
  const t = setup(); t.loader.want(["a", "b"]); await t.finish("a");
  t.loader.clear(); expect(t.released).toEqual(["data:a"]);
  await t.finish("b"); expect(t.released).toEqual(["data:a", "data:b"]);
  expect(await t.loader.take("a")).toBeNull();
});

test("the key function treats differently written paths as one file", async () => {
  const release = vi.fn(), read = vi.fn(async (p: string) => ({ value: p, stamp: { len: 1, modified_ms: 1 } }));
  const loader = new Preloader<string>({ read, stat: async () => ({ len: 1, modified_ms: 1 }), release, key: p => p.toLowerCase() });
  loader.want(["A.png"]); await new Promise(r => setTimeout(r, 0)); loader.want(["a.PNG"]); await new Promise(r => setTimeout(r, 0));
  expect(read).toHaveBeenCalledTimes(1); expect(release).not.toHaveBeenCalled();
});

test("the next want retries a read that failed before", async () => {
  const t = setup(); t.failing.add("a"); t.loader.want(["a"]); await t.finish("a");
  t.failing.delete("a"); t.loader.want(["a"]); await t.finish("a");
  expect(t.reads).toEqual(["a", "a"]); expect(await t.loader.take("a")).toBe("data:a");
});
