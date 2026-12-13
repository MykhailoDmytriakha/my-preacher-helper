/**
 * The browser's Web Locks for the devices of one world. A device holds a lock for as long as its code holds it; a device that dies
 * holds nothing from that moment, as a killed browser process does. Same behaviour the engine relies on: exclusive and shared modes,
 * `ifAvailable`, waiting requests in order, `query()` of what is held.
 */
type Mode = 'exclusive' | 'shared';
interface Holder { owner: object | undefined; mode: Mode; release: () => void }
interface Waiter { owner: object | undefined; mode: Mode; grant: () => void; signal?: AbortSignal }
type Options = { ifAvailable?: boolean; mode?: Mode; signal?: AbortSignal };
type Callback<T> = (lock: { name: string; mode: Mode } | null) => T | Promise<T>;

export class WorldLocks {
  private readonly holders = new Map<string, Holder[]>();
  private readonly waiters = new Map<string, Waiter[]>();
  constructor(private readonly currentOwner: () => object | undefined) {}

  private free(name: string, mode: Mode): boolean {
    const holding = this.holders.get(name) ?? [];
    return mode === 'shared' ? holding.every(holder => holder.mode === 'shared') : holding.length === 0;
  }

  private drain(name: string): void {
    const queue = this.waiters.get(name) ?? [];
    while (queue.length && this.free(name, queue[0].mode)) queue.shift()!.grant();
  }

  request<T>(name: string, optionsOrCallback: Options | Callback<T>, maybeCallback?: Callback<T>): Promise<T | undefined> {
    const options = typeof optionsOrCallback === 'function' ? {} : optionsOrCallback;
    const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback) as Callback<T>;
    const mode = options.mode ?? 'exclusive', owner = this.currentOwner();
    return new Promise<T | undefined>((resolve, reject) => {
      const run = () => {
        const release = new Promise<void>(settle => {
          const holder: Holder = { owner, mode, release: settle };
          this.holders.set(name, [...(this.holders.get(name) ?? []), holder]);
        });
        const holder = this.holders.get(name)!.at(-1)!;
        const outcome = Promise.resolve().then(() => callback({ name, mode }));
        Promise.race([outcome, release.then(() => undefined)]).then(resolve, reject)
          .finally(() => {
            this.holders.set(name, (this.holders.get(name) ?? []).filter(item => item !== holder));
            this.drain(name);
          });
      };
      if (options.ifAvailable && !this.free(name, mode)) { Promise.resolve().then(() => callback(null)).then(resolve, reject); return; }
      if (this.free(name, mode) && !(this.waiters.get(name)?.length)) { run(); return; }
      const waiter: Waiter = { owner, mode, grant: run, signal: options.signal };
      this.waiters.set(name, [...(this.waiters.get(name) ?? []), waiter]);
      options.signal?.addEventListener('abort', () => {
        this.waiters.set(name, (this.waiters.get(name) ?? []).filter(item => item !== waiter));
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      }, { once: true });
    });
  }

  async query() {
    return { held: [...this.holders].flatMap(([name, list]) => list.map(holder => ({ name, mode: holder.mode }))), pending: [] };
  }

  /** The owner is gone: every lock it held is let go, held callbacks settle and waiting requests are served. */
  releaseAll(owner: object): void {
    for (const [name, list] of this.holders) {
      for (const holder of list.filter(item => item.owner === owner)) holder.release();
      this.holders.set(name, list.filter(item => item.owner !== owner));
      this.waiters.set(name, (this.waiters.get(name) ?? []).filter(waiter => waiter.owner !== owner));
      this.drain(name);
    }
  }
}
