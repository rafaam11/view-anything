/** Serialize scene swaps, even when a previous WebGL upload is still unwinding. */
export class Preview {
  private revision = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private active?: AbortController;
  private swap = Promise.resolve();

  constructor(private readonly api: {
    cancel(revision: number): void;
    generate(code: string, revision: number): Promise<ArrayBuffer>;
    replace(data: ArrayBuffer, signal: AbortSignal): Promise<void>;
    complete(error?: unknown): void;
  }) {}

  schedule(code: string, delay = 0) {
    clearTimeout(this.timer);
    const revision = ++this.revision;
    if (this.active) {
      this.active.abort();
      this.api.cancel(revision);
    }
    this.timer = setTimeout(() => void this.run(code, revision), delay);
  }

  private async run(code: string, revision: number) {
    const controller = this.active = new AbortController();
    const { signal } = controller;
    try {
      const bytes = await this.api.generate(code, revision);
      if (signal.aborted) return;
      const next = this.swap.then(async () => {
        if (!signal.aborted) await this.api.replace(bytes, signal);
      });
      this.swap = next.catch(() => {});
      await next;
      if (!signal.aborted) this.api.complete();
    } catch (e) {
      if (!signal.aborted) this.api.complete(e);
    } finally {
      if (this.active === controller) this.active = undefined;
    }
  }
}
