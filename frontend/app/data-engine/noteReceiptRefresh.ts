interface WaitingRead {
  finish: (latest: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Only the extra server read is shared. Every Save still receives its own
 * answer immediately. A stalled delivery must not hold up a newer phone edit. */
export class NoteReceiptRefresh {
  private readonly waiting = new Map<string, WaitingRead>();

  isWaiting(id: string): boolean {
    return this.waiting.has(id);
  }

  afterBurst(id: string, delivery: Promise<void> | null, hasMore: boolean): Promise<boolean> {
    const previous = this.waiting.get(id);
    if (!delivery || (!previous && !hasMore)) return Promise.resolve(true);
    return new Promise(resolve => {
      if (previous) {
        previous.finish(false);
        previous.finish = resolve;
        return;
      }
      const flush = () => {
        if (this.waiting.get(id) !== pending) return;
        clearTimeout(pending.timer);
        this.waiting.delete(id);
        pending.finish(true);
      };
      // Bound from the first reply, even when more keep arriving.
      const pending = { finish: resolve, timer: setTimeout(flush, 2000) };
      this.waiting.set(id, pending);
      void delivery.then(flush, flush);
    });
  }

  clear(): void {
    for (const pending of this.waiting.values()) {
      clearTimeout(pending.timer);
      pending.finish(false);
    }
    this.waiting.clear();
  }
}
