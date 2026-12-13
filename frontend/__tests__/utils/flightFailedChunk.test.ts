/** @jest-environment node */
/**
 * The router's reader of a page («Flight», `react-server-dom-webpack`, the copy inside Next) keeps the promise of a chunk it
 * asked for. When the chunk failed to load, that failed promise is what every later page needing it receives: the file is not
 * asked for again until the document is loaded anew. This is why the boundary's «try again» (`reset`) cannot recover a page
 * whose code failed to load, and why `chunkLoadRecovery` reloads the document instead.
 */
const nextFlight = 'next/dist/compiled/react-server-dom-webpack/client.browser';

function pageStream(chunk: string): ReadableStream<Uint8Array> {
  const rows = `1:I["module-1",["${chunk}","static/chunks/${chunk}.js"],"default"]\n0:["$","div",null,{"children":"$L1"}]\n`;
  return new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(rows)); controller.close(); } });
}

describe('a chunk that failed to load, seen by the reader of the next page', () => {
  const load = jest.fn<Promise<void>, [string]>();
  beforeEach(() => {
    jest.resetModules();
    load.mockReset();
    Object.assign(globalThis, {
      __webpack_chunk_load__: load,
      __webpack_require__: () => ({ __esModule: true, default: () => null }),
    });
  });
  afterEach(() => { Reflect.deleteProperty(globalThis, '__webpack_chunk_load__'); Reflect.deleteProperty(globalThis, '__webpack_require__'); });

  it('does not ask for the same chunk again once the network is back (the reason the boundary reloads the document)', async () => {
    const { createFromReadableStream } = jest.requireActual(nextFlight) as { createFromReadableStream: (stream: ReadableStream<Uint8Array>, options?: object) => Promise<unknown> };
    load.mockRejectedValueOnce(new Error('Loading chunk 63 failed.'));
    await createFromReadableStream(pageStream('63'), {}).catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(load).toHaveBeenCalledTimes(1);

    // The network is back; the next page needs the same chunk. It receives the failed answer: no second request is made.
    // If a Next upgrade changes this (the test then fails with 2 calls), `chunkLoadRecovery` may drop its reload.
    load.mockResolvedValue(undefined);
    await createFromReadableStream(pageStream('63'), {}).catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(load).toHaveBeenCalledTimes(1);
  });
});
