/**
 * Storage in this browser (IndexedDB): price data, results and saved versions.
 * If the browser blocks it (some private windows do), everything still works until the page closes.
 */
import type { Bars } from '../core/bars';
import type { ExchangeId } from '../core/markets';

const NAME = 'trading-portal-strategies';
const STORES = ['series', 'results', 'versions'] as const;
export type StoreName = (typeof STORES)[number];

export interface StoredSeries {
    /** source:symbol:timeframe */
    key: string;
    source: 'delta' | 'csv' | 'sample';
    symbol: string;
    name: string;
    ex: ExchangeId;
    bars: Bars;
    tick: number;
    qtyStep: number;
    pointValue: number;
    addedAt: number;
    /** Oldest time that was asked for, so a shorter answer is known to be all there is. */
    askedFrom?: number;
    notes?: string[];
}

let opening: Promise<IDBDatabase | null> | null = null;
const memory = new Map<StoreName, Map<string, unknown>>(STORES.map((s) => [s, new Map()]));
export let persistent = true;

function open(): Promise<IDBDatabase | null> {
    opening ??= new Promise((resolve) => {
        const off = (): void => {
            persistent = false;
            resolve(null);
        };
        try {
            const r = indexedDB.open(NAME, 1);
            r.onupgradeneeded = () => {
                for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'key' });
            };
            r.onsuccess = () => {
                // Another tab may need to upgrade the store later: let go when asked.
                r.result.onversionchange = () => r.result.close();
                resolve(r.result);
            };
            r.onerror = off;
            r.onblocked = off;
        } catch {
            off();
        }
    });
    return opening;
}

async function use<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await open();
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        // A write only counts once the transaction has finished.
        if (mode === 'readwrite') tx.oncomplete = () => resolve(req.result);
        else req.onsuccess = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Storage failed'));
    });
}

export async function get<T>(store: StoreName, key: string): Promise<T | undefined> {
    if (!(await open())) return memory.get(store)!.get(key) as T | undefined;
    return use<T>(store, 'readonly', (s) => s.get(key) as IDBRequest<T>);
}

export async function all<T>(store: StoreName): Promise<T[]> {
    if (!(await open())) return [...memory.get(store)!.values()] as T[];
    return (await use<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)) ?? [];
}

/** Saves a record. Falls back to memory when the browser's storage is full. */
export async function put(store: StoreName, value: { key: string }): Promise<boolean> {
    if (await open()) {
        try {
            await use(store, 'readwrite', (s) => s.put(value));
            return true;
        } catch (e) {
            console.warn('[strategies] could not save to browser storage', e);
        }
    }
    memory.get(store)!.set(value.key, value);
    return false;
}

export async function remove(store: StoreName, key: string): Promise<void> {
    memory.get(store)!.delete(key);
    if (await open()) await use(store, 'readwrite', (s) => s.delete(key));
}
