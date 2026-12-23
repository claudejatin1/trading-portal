/**
 * Made-up candles for trying the page without a connection. The prices are random numbers shaped
 * like a market (changing trends, busy and quiet periods, volume that follows movement).
 * Results on them say nothing about real performance, and the page labels them that way.
 */
import { MIN, istMinute, type Row } from './bars';

function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export interface SampleOptions {
    /** Candle length in minutes. */
    tf: number;
    bars: number;
    /** Open time of the last candle. */
    end: number;
    start: number;
    seed: number;
    tick: number;
    /** Share of movement that follows the common market factor, 0 to 1. */
    follow?: number;
}

/** Deterministic: the same options always give the same candles. */
export function sampleRows(o: SampleOptions): Row[] {
    const own = rng(o.seed);
    // Two sample markets share this stream, so they move together like related coins do.
    const common = rng(77);
    const norm = (r: () => number): number => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    const follow = o.follow ?? 0.8;
    const steps = 6;
    const base = 0.0006 * Math.sqrt(o.tf / 1 / steps);
    const rows: Row[] = [];
    let p = o.start;
    let vol = 1;
    let drift = 0;
    let left = 0;
    let flow = 1;
    const snap = (x: number): number => Number((Math.round(x / o.tick) * o.tick).toFixed(8));
    const t0 = o.end - (o.bars - 1) * o.tf * MIN;
    for (let i = 0; i < o.bars; i++) {
        const time = t0 + i * o.tf * MIN;
        if (left-- <= 0) {
            left = Math.floor((400 + common() * 2400) / Math.sqrt(o.tf));
            drift = (common() - 0.495) * 0.035;
        }
        vol = Math.max(0.35, Math.min(4, vol * 0.985 + 0.015 + 0.09 * (Math.abs(norm(common)) - 0.8) * vol));
        const m = istMinute(time);
        const busy = m >= 1080 && m < 1380 ? 1.45 : m >= 540 && m < 660 ? 1.2 : m >= 120 && m < 480 ? 0.7 : 1;
        const open = snap(p);
        let hi = open;
        let lo = open;
        let path = 0;
        for (let k = 0; k < steps; k++) {
            const z = follow * norm(common) + Math.sqrt(1 - follow * follow) * norm(own);
            const jump = common() < 0.0006 ? 6 : 1;
            const r = base * vol * busy * (z * jump + drift);
            p *= 1 + r;
            path += Math.abs(r);
            hi = Math.max(hi, p);
            lo = Math.min(lo, p);
        }
        const close = snap(p);
        p = close;
        // Volume follows movement, comes in waves, and now and then spikes.
        flow = Math.max(0.25, Math.min(3, flow * 0.94 + 0.06 + 0.16 * norm(own)));
        const spike = own() < 0.02 ? 2 + 3 * own() : 1;
        const size = (path / (base * steps)) * flow * spike * (0.6 + 0.8 * own()) * 900 * Math.sqrt(o.tf);
        rows.push({ time, open, high: Math.max(open, close, snap(hi)), low: Math.min(open, close, snap(lo)), close, volume: Math.round(size) + 1 });
    }
    return rows;
}
