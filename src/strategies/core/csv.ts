/** Reading price files and writing results. */
import { MIN, type Row } from './bars';
import type { Trade } from './engine';

export interface ParsedCsv {
    rows: Row[];
    /** Candle length in minutes, worked out from the timestamps. */
    tf: number;
    skipped: number;
    /** True when times carry no zone, so India time was assumed. */
    noZone: boolean;
    notes: string[];
}

const ISO = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;
const DMY = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const IST = 330 * MIN;

/** A timestamp in epoch ms. Clock times without a zone are read as India time. */
export function parseTime(raw: string, dayFirst: boolean): number {
    const s = raw.trim().replace(/^"|"$/g, '');
    if (/^\d{9,11}(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
    if (/^\d{12,14}$/.test(s)) return Number(s);
    let m = ISO.exec(s);
    if (m) {
        const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
        const z = m[7];
        if (!z) return t - IST;
        if (/^z$/i.test(z)) return t;
        const off = (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(-2)));
        return t - off * MIN;
    }
    m = DMY.exec(s);
    if (m) {
        const [d, mo] = dayFirst ? [+m[1]!, +m[2]!] : [+m[2]!, +m[1]!];
        if (mo > 12 || d > 31) return NaN;
        return Date.UTC(+m[3]!, mo - 1, d, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - IST;
    }
    return NaN;
}

function splitLine(line: string, sep: string): string[] {
    if (!line.includes('"')) return line.split(sep);
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (const ch of line) {
        if (ch === '"') quoted = !quoted;
        else if (ch === sep && !quoted) {
            out.push(cur);
            cur = '';
        } else cur += ch;
    }
    out.push(cur);
    return out;
}

/** Timestamp, Open, High, Low, Close, Volume. A separate date and time column also works. */
export function parseCsv(text: string): ParsedCsv {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error('The file has no rows of prices.');
    const first = lines[0]!;
    const sep = [',', ';', '\t', '|'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
    const head = splitLine(first, sep).map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ''));
    const hasHead = head.some((h) => /^(open|o|high|close|timestamp|datetime|date|time)$/.test(h));
    const find = (...names: string[]): number => head.findIndex((h) => names.includes(h));
    let ti = 0;
    let ti2 = -1;
    let oi = 1;
    let hi = 2;
    let li = 3;
    let ci = 4;
    let vi = 5;
    if (hasHead) {
        ti = find('timestamp', 'datetime', 'date', 'time', 'opentime', 'unix');
        if (find('timestamp', 'datetime') < 0 && find('date') >= 0 && find('time') >= 0) {
            ti = find('date');
            ti2 = find('time');
        }
        oi = find('open', 'o');
        hi = find('high', 'h');
        li = find('low', 'l');
        ci = find('close', 'c', 'ltp', 'last');
        vi = find('volume', 'vol', 'v', 'qty', 'totaltradedquantity', 'tradedvolume');
        const missing = [['Timestamp', ti], ['Open', oi], ['High', hi], ['Low', li], ['Close', ci]].filter((x) => (x[1] as number) < 0).map((x) => x[0]);
        if (missing.length) throw new Error(`Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. The file needs Timestamp, Open, High, Low, Close, Volume.`);
    }
    const body = lines.slice(hasHead ? 1 : 0);
    const stamp = (f: string[]): string => (ti2 >= 0 ? `${f[ti]!.trim()} ${f[ti2]!.trim()}` : f[ti] ?? '');
    // 03/04/2026 could be either way round. A first number above 12 settles it; otherwise day comes first, as in India.
    let dayFirst = true;
    for (const l of body.slice(0, 5000)) {
        const m = DMY.exec(stamp(splitLine(l, sep)).trim().replace(/^"|"$/g, ''));
        if (!m) break;
        if (+m[1]! > 12) break;
        if (+m[2]! > 12) {
            dayFirst = false;
            break;
        }
    }
    const sampleTime = stamp(splitLine(body[0]!, sep)).trim().replace(/^"|"$/g, '');
    const noZone = !/^\d{9,14}(\.\d+)?$/.test(sampleTime) && !/(Z|[+-]\d{2}:?\d{2})$/i.test(sampleTime.replace(/^\d{4}-\d{1,2}-\d{1,2}/, '').replace(/^\d{1,2}-\d{1,2}-\d{4}/, ''));
    const rows: Row[] = [];
    let skipped = 0;
    let badRange = 0;
    for (const l of body) {
        const f = splitLine(l, sep);
        const n = (i: number): number => (i < 0 || f[i] == null || f[i]!.trim() === '' ? NaN : Number(f[i]!.trim().replace(/"/g, '').replace(/,/g, '')));
        const time = parseTime(stamp(f), dayFirst);
        const [open, high, low, close] = [n(oi), n(hi), n(li), n(ci)];
        const volume = n(vi);
        if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) {
            skipped++;
            continue;
        }
        if (high < Math.max(open, close) || low > Math.min(open, close)) badRange++;
        rows.push({ time, open, high: Math.max(open, high, low, close), low: Math.min(open, high, low, close), close, volume: Number.isFinite(volume) ? volume : 0 });
    }
    if (rows.length < 50) throw new Error(`Only ${rows.length} usable rows were found. Check that the columns are Timestamp, Open, High, Low, Close, Volume.`);
    rows.sort((a, b) => a.time - b.time);
    const uniq: Row[] = [];
    let dup = 0;
    for (const r of rows) {
        if (uniq.length && uniq[uniq.length - 1]!.time === r.time) {
            uniq[uniq.length - 1] = r;
            dup++;
        } else uniq.push(r);
    }
    const gaps = new Map<number, number>();
    for (let i = 1; i < uniq.length; i++) {
        const g = Math.round((uniq[i]!.time - uniq[i - 1]!.time) / MIN);
        gaps.set(g, (gaps.get(g) ?? 0) + 1);
    }
    const tf = [...gaps].sort((a, b) => b[1] - a[1])[0]![0];
    const notes: string[] = [];
    if (skipped) notes.push(`${skipped} unreadable row${skipped > 1 ? 's' : ''} left out`);
    if (dup) notes.push(`${dup} repeated timestamp${dup > 1 ? 's' : ''} merged`);
    if (badRange) notes.push(`${badRange} row${badRange > 1 ? 's' : ''} had a high or low inside the open and close, and were corrected`);
    if (vi < 0) notes.push('No volume column, so strategies that use volume will not trade');
    return { rows: uniq, tf, skipped, noZone, notes };
}

/**
 * Candle lists as JSON, such as [[time, open, high, low, close, volume], ...] or objects with those
 * names, at the top level or inside data / candles / result. Returned as CSV text for parseCsv.
 */
export function jsonToCsv(text: string): string {
    let v: unknown = JSON.parse(text);
    for (let depth = 0; depth < 4 && v && !Array.isArray(v) && typeof v === 'object'; depth++) {
        const o = v as Record<string, unknown>;
        v = o.candles ?? o.data ?? o.result ?? o.values ?? Object.values(o).find(Array.isArray);
    }
    if (!Array.isArray(v) || !v.length) throw new Error('The reply holds no list of candles.');
    const get = (o: Record<string, unknown>, ...names: string[]): unknown => names.map((n) => o[n]).find((x) => x != null);
    const lines = v.map((r) => {
        if (Array.isArray(r)) return r.slice(0, 6).join(',');
        const o = Object.fromEntries(Object.entries(r as object).map(([k, x]) => [k.toLowerCase(), x]));
        return [get(o, 'timestamp', 'time', 'datetime', 'date', 't'), get(o, 'open', 'o'), get(o, 'high', 'h'), get(o, 'low', 'l'), get(o, 'close', 'c'), get(o, 'volume', 'vol', 'v') ?? ''].join(',');
    });
    return `Timestamp,Open,High,Low,Close,Volume\n${lines.join('\n')}`;
}

export const istStamp = (ms: number): string => new Date(ms + IST).toISOString().slice(0, 16).replace('T', ' ');

const cell = (v: string | number): string => {
    let s = typeof v === 'number' ? (Number.isFinite(v) ? String(Number(v.toFixed(8))) : '') : v;
    // Text that a spreadsheet would run as a formula is stored as text.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csvLine = (r: (string | number)[]): string => r.map(cell).join(',');

export function tradesCsv(trades: Trade[]): string {
    const head = ['No', 'Side', 'Entry time (IST)', 'Entry price', 'Exit time (IST)', 'Exit price', 'Quantity', 'Stop-loss', 'Target', 'Gross P&L', 'Charges', 'Net P&L', 'Net %', 'R multiple', 'Candles held', 'Exit reason'];
    return [csvLine(head), ...trades.map((t, i) => csvLine([i + 1, t.side > 0 ? 'Long' : 'Short', istStamp(t.entryTime), t.entry, istStamp(t.exitTime), t.exit, t.qty, t.stop, t.target, t.gross, t.costs, t.net, t.pct, t.r, t.bars, t.reason]))].join('\n');
}
