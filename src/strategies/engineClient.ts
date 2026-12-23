/** Talks to the background worker. */
import type { Reply, Request } from './worker';

type Waiting = { resolve: (v: unknown) => void; reject: (e: Error) => void; progress?: (a: number, b: number) => void };

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, Waiting>();

function start(): Worker {
    if (worker) return worker;
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => {
        const r = e.data;
        const w = waiting.get(r.id);
        if (!w) return;
        if ('progress' in r) return w.progress?.(...r.progress);
        waiting.delete(r.id);
        if (r.ok) w.resolve(r.value);
        else w.reject(new Error(r.error));
    };
    worker.onerror = (e) => {
        const err = new Error(e.message || 'The backtest engine stopped. Reload the page.');
        for (const w of waiting.values()) w.reject(err);
        waiting.clear();
        worker = null;
    };
    return worker;
}

export interface Job<T> {
    promise: Promise<T>;
    cancel(): void;
}

export function send<T>(req: Request, progress?: (a: number, b: number) => void): Job<T> {
    const id = nextId++;
    const w = start();
    const promise = new Promise<unknown>((resolve, reject) => {
        waiting.set(id, { resolve, reject, progress });
        w.postMessage({ id, req });
    }) as Promise<T>;
    return { promise, cancel: () => w.postMessage({ id: nextId++, req: { type: 'cancel', target: id } satisfies Request }) };
}
export const ask = <T>(req: Request, progress?: (a: number, b: number) => void): Promise<T> => send<T>(req, progress).promise;
