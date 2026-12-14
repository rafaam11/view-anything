/** What identifies a file's content cheaply: unchanged means the preloaded copy is still the file. */
export interface Stamp { len: number; modified_ms: number | null }

export interface PreloadDeps<T> {
  /** Reads one file. The stamp must be taken before the bytes, so a change in between shows up as a mismatch. */
  read(path: string): Promise<{ value: T; stamp: Stamp }>;
  stat(path: string): Promise<Stamp>;
  release(value: T): void;
  /** Identity of a path (case and separators), default: the path itself. */
  key?(path: string): string;
}

interface Entry<T> { state: "reading" | "ready" | "failed"; done: Promise<void>; value?: T; stamp?: Stamp; dropped: boolean }

/**
 * Keeps the files the user is about to open read and decoded. It knows nothing about the DOM or Tauri:
 * reads, change checks and cleanup are injected. One read at a time, in the order of `want`; a failed
 * read is forgotten silently (opening the file for real reports the error).
 */
export class Preloader<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private wanted: string[] = [];
  private pumping = false;

  constructor(private readonly deps: PreloadDeps<T>) {}

  private key(path: string) { return this.deps.key ? this.deps.key(path) : path; }

  /** The paths to keep, most wanted first. Anything else already read is released. */
  want(paths: string[]): void {
    this.wanted = paths.slice();
    const keep = new Set(paths.map(p => this.key(p)));
    // A failed read is retried by the next call (the file may have shrunk or been unlocked), never within one.
    for (const [k, e] of [...this.entries]) if (!keep.has(k) || e.state === "failed") this.drop(k);
    void this.pump();
  }

  /** The preloaded value for `path`, handing over ownership, or null when there is none or the file changed since. */
  async take(path: string): Promise<T | null> {
    const k = this.key(path), entry = this.entries.get(k);
    this.wanted = this.wanted.filter(p => this.key(p) !== k);
    if (!entry) return null;
    await entry.done;
    if (this.entries.get(k) !== entry) return null;
    this.entries.delete(k);
    if (entry.state !== "ready") return null;
    try {
      const now = await this.deps.stat(path);
      if (now.len === entry.stamp!.len && now.modified_ms === entry.stamp!.modified_ms) return entry.value as T;
    } catch { /* the file is gone or unreadable: read it for real */ }
    this.deps.release(entry.value as T);
    return null;
  }

  /** Releases everything, including reads still running. */
  clear(): void {
    this.wanted = [];
    for (const k of [...this.entries.keys()]) this.drop(k);
  }

  private drop(k: string): void {
    const entry = this.entries.get(k); this.entries.delete(k);
    if (!entry) return;
    if (entry.state === "ready") this.deps.release(entry.value as T);
    else if (entry.state === "reading") entry.dropped = true;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return; this.pumping = true;
    try {
      for (;;) {
        const path = this.wanted.find(p => !this.entries.has(this.key(p)));
        if (path === undefined) break;
        const entry = { state: "reading", dropped: false } as Entry<T>;
        entry.done = this.run(path, entry); this.entries.set(this.key(path), entry);
        await entry.done;
      }
    } finally { this.pumping = false; }
  }

  private async run(path: string, entry: Entry<T>): Promise<void> {
    try {
      const { value, stamp } = await this.deps.read(path);
      if (entry.dropped) { this.deps.release(value); return; }
      entry.value = value; entry.stamp = stamp; entry.state = "ready";
    } catch { entry.state = "failed"; }
  }
}
