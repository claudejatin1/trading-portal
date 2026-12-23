/** The page's own small charts, drawn as SVG. Each one answers to touch, mouse and keyboard. */
import { esc } from './dom';

const NS = 'http://www.w3.org/2000/svg';
const COLORS = { up: '#26a69a', down: '#ef5350', line: '#4c8dff', grid: '#1d2431', muted: '#7d8494', text: '#d1d4dc', none: '#4a5264', high: '#5fd4c8' };
/** Checked for colour-blind separation on the page background. Always used with a named legend. */
export const SERIES = ['#d98a00', '#4c8dff', '#d9608f', '#1f9fb0', '#a07be8'];

interface Draw {
    (w: number): void;
}

/** Redraw when the space available changes. */
function responsive(host: HTMLElement, draw: Draw): void {
    let last = 0;
    const go = (): void => {
        const w = Math.floor(host.clientWidth);
        if (w < 40 || w === last) return;
        last = w;
        draw(w);
    };
    new ResizeObserver(go).observe(host);
    go();
}

const el = (name: string, attrs: Record<string, string | number>, text?: string): SVGElement => {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (text != null) n.textContent = text;
    return n;
};

function ticks(lo: number, hi: number, n: number): number[] {
    if (!(hi > lo)) return [lo];
    const raw = (hi - lo) / n;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw)!;
    const out: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
    return out;
}

function tip(host: HTMLElement): { show(x: number, y: number, html: string): void; hide(): void } {
    const t = document.createElement('div');
    t.className = 'tip';
    t.hidden = true;
    host.append(t);
    return {
        show(x, y, html) {
            t.innerHTML = html;
            t.hidden = false;
            const w = t.offsetWidth;
            t.style.left = `${Math.max(0, Math.min(host.clientWidth - w, x - w / 2))}px`;
            t.style.top = `${Math.max(0, y)}px`;
        },
        hide() {
            t.hidden = true;
        },
    };
}

// ── lines ──────────────────────────────────────────────────────────────────────────

export interface LineSeries {
    name: string;
    color: string;
    t: number[];
    v: number[];
}

export interface LineOptions {
    height: number;
    format: (v: number) => string;
    time: (ms: number) => string;
    /** Marks where unseen data begins. */
    split?: { t: number; label: string };
    /** Fill down to this value. */
    fillTo?: number;
    /** A level worth marking, such as the starting capital. */
    base?: number;
    label: string;
}

export function lineChart(host: HTMLElement, series: LineSeries[], o: LineOptions): void {
    host.classList.add('plot');
    host.replaceChildren();
    const all = series.filter((s) => s.t.length > 1);
    if (!all.length) return;
    const holder = document.createElement('div');
    holder.style.position = 'relative';
    host.append(holder);
    const t = tip(host);
    const t0 = Math.min(...all.map((s) => s.t[0]!));
    const t1 = Math.max(...all.map((s) => s.t[s.t.length - 1]!));
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of all) {
        for (const v of s.v) {
            if (v < lo) lo = v;
            if (v > hi) hi = v;
        }
    }
    if (o.fillTo != null) {
        lo = Math.min(lo, o.fillTo);
        hi = Math.max(hi, o.fillTo);
    }
    if (o.base != null) {
        lo = Math.min(lo, o.base);
        hi = Math.max(hi, o.base);
    }
    if (hi === lo) {
        hi += 1;
        lo -= 1;
    }
    const pad = (hi - lo) * 0.06;
    if (o.fillTo !== hi) hi += pad;
    if (o.fillTo !== lo) lo -= pad;

    responsive(host, (w) => {
        const h = o.height;
        const yt = ticks(lo, hi, Math.max(2, Math.round(h / 45)));
        const left = Math.min(72, Math.max(34, ...yt.map((v) => o.format(v).length * 6.4 + 8)));
        const box = { l: left, r: 8, t: 8, b: 20 };
        const X = (ms: number): number => box.l + ((ms - t0) / (t1 - t0)) * (w - box.l - box.r);
        const Y = (v: number): number => box.t + ((hi - v) / (hi - lo)) * (h - box.t - box.b);
        const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': o.label, tabindex: 0 });
        for (const v of yt) {
            svg.append(el('line', { x1: box.l, x2: w - box.r, y1: Y(v), y2: Y(v), stroke: COLORS.grid }));
            svg.append(el('text', { x: box.l - 6, y: Y(v) + 3.5, 'text-anchor': 'end', class: 'ax' }, o.format(v)));
        }
        const nx = Math.max(2, Math.min(6, Math.floor(w / 130)));
        for (let i = 0; i <= nx; i++) {
            const ms = t0 + ((t1 - t0) * i) / nx;
            svg.append(el('text', { x: X(ms), y: h - 5, 'text-anchor': i === 0 ? 'start' : i === nx ? 'end' : 'middle', class: 'ax' }, o.time(ms)));
        }
        if (o.base != null) svg.append(el('line', { x1: box.l, x2: w - box.r, y1: Y(o.base), y2: Y(o.base), stroke: COLORS.muted, 'stroke-dasharray': '6 4', 'stroke-width': 1 }));
        if (o.split && o.split.t > t0 && o.split.t < t1) {
            const x = X(o.split.t);
            svg.append(el('rect', { x, y: box.t, width: w - box.r - x, height: h - box.t - box.b, fill: '#4c8dff', opacity: 0.07 }));
            svg.append(el('line', { x1: x, x2: x, y1: box.t, y2: h - box.b, stroke: COLORS.muted }));
            const right = x > w - 120;
            svg.append(el('text', { x: right ? x - 6 : x + 6, y: box.t + 10, 'text-anchor': right ? 'end' : 'start', class: 'ax' }, o.split.label));
        }
        for (const s of all) {
            const d = s.t.map((ms, i) => `${i ? 'L' : 'M'}${X(ms).toFixed(1)} ${Y(s.v[i]!).toFixed(1)}`).join('');
            if (o.fillTo != null) svg.append(el('path', { d: `${d}L${X(s.t[s.t.length - 1]!).toFixed(1)} ${Y(o.fillTo)}L${X(s.t[0]!).toFixed(1)} ${Y(o.fillTo)}Z`, fill: s.color, opacity: 0.12 }));
            svg.append(el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        }
        const cross = el('line', { y1: box.t, y2: h - box.b, stroke: COLORS.muted, visibility: 'hidden' });
        svg.append(cross);
        const dots = all.map((s) => {
            const c = el('circle', { r: 4, fill: s.color, stroke: '#0b0e14', 'stroke-width': 2, visibility: 'hidden' });
            svg.append(c);
            return c;
        });
        holder.replaceChildren(svg);
        const at = (ms: number): void => {
            const lead = all[0]!;
            let i = 0;
            let best = Infinity;
            for (let k = 0; k < lead.t.length; k++) {
                const d = Math.abs(lead.t[k]! - ms);
                if (d < best) {
                    best = d;
                    i = k;
                }
            }
            const when = lead.t[i]!;
            cur = when;
            const x = X(when);
            cross.setAttribute('x1', String(x));
            cross.setAttribute('x2', String(x));
            cross.setAttribute('visibility', 'visible');
            const rows = all.map((s, k) => {
                let j = 0;
                while (j < s.t.length - 1 && s.t[j + 1]! <= when) j++;
                dots[k]!.setAttribute('cx', String(X(s.t[j]!)));
                dots[k]!.setAttribute('cy', String(Y(s.v[j]!)));
                dots[k]!.setAttribute('visibility', 'visible');
                return `<div><i style="background:${s.color}"></i><b>${esc(o.format(s.v[j]!))}</b> ${all.length > 1 ? esc(s.name) : ''}</div>`;
            });
            t.show(x, 4, `${rows.join('')}<small>${esc(o.time(when))}</small>`);
        };
        let cur = t1;
        const hide = (): void => {
            t.hide();
            cross.setAttribute('visibility', 'hidden');
            dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
        };
        const move = (e: PointerEvent): void => at(t0 + ((e.clientX - svg.getBoundingClientRect().left - box.l) / (w - box.l - box.r)) * (t1 - t0));
        svg.addEventListener('pointermove', move as EventListener);
        svg.addEventListener('pointerdown', move as EventListener);
        svg.addEventListener('pointerleave', hide);
        svg.addEventListener('blur', hide);
        svg.addEventListener('keydown', ((e: KeyboardEvent) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            at(Math.max(t0, Math.min(t1, cur + ((e.key === 'ArrowLeft' ? -1 : 1) * (t1 - t0)) / 40)));
        }) as EventListener);
    });
}

// ── 100 results at a glance ────────────────────────────────────────────────────────

export interface StripItem {
    id: string;
    name: string;
    value: number;
    kind: 'high' | 'profitable' | 'under' | 'none';
    note: string;
}
const STRIP_COLOR = { high: COLORS.high, profitable: COLORS.up, under: COLORS.down, none: COLORS.none };

/** One bar per strategy, best to worst. Press a bar (or arrow keys and Enter) to open it. */
export function strip(host: HTMLElement, items: StripItem[], format: (v: number) => string, open: (id: string) => void): void {
    host.classList.add('plot', 'strip');
    host.replaceChildren();
    const holder = document.createElement('div');
    host.append(holder);
    const t = tip(host);
    const hi = Math.max(5, ...items.map((i) => i.value));
    const lo = Math.min(-5, ...items.map((i) => i.value));
    responsive(host, (w) => {
        const h = w < 600 ? 150 : 180;
        const top = 12;
        const bottom = 6;
        const left = 40;
        const slot = (w - left) / items.length;
        const bar = Math.max(1.5, Math.min(14, slot - (slot > 5 ? 2 : 1)));
        const Y = (v: number): number => top + ((hi - v) / (hi - lo)) * (h - top - bottom);
        const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, tabindex: 0, role: 'application', 'aria-label': `${items.length} strategies ranked by return on unseen data. Use the arrow keys to move and Enter to open.` });
        for (const v of ticks(lo, hi, 4)) {
            svg.append(el('line', { x1: left, x2: w, y1: Y(v), y2: Y(v), stroke: v === 0 ? COLORS.muted : COLORS.grid }));
            svg.append(el('text', { x: left - 6, y: Y(v) + 3.5, 'text-anchor': 'end', class: 'ax' }, format(v)));
        }
        const bars = items.map((it, i) => {
            const y = Math.min(Y(0), Y(it.value));
            const r = el('rect', { x: left + i * slot + (slot - bar) / 2, y, width: bar, height: Math.max(1.5, Math.abs(Y(it.value) - Y(0))), fill: STRIP_COLOR[it.kind], rx: Math.min(2, bar / 2) });
            svg.append(r);
            return r;
        });
        holder.replaceChildren(svg);
        let at = -1;
        const pick = (i: number): void => {
            if (at >= 0) bars[at]!.removeAttribute('class');
            at = Math.max(0, Math.min(items.length - 1, i));
            bars[at]!.setAttribute('class', 'hit');
            const it = items[at]!;
            t.show(left + at * slot + slot / 2, h - 2, `<div><b>${esc(format(it.value))}</b> ${esc(it.name)}</div><small>${esc(it.id)}, ${esc(it.note)}</small>`);
        };
        const index = (e: PointerEvent): number => Math.floor((e.clientX - svg.getBoundingClientRect().left - left) / slot);
        svg.addEventListener('pointermove', ((e: PointerEvent) => pick(index(e))) as EventListener);
        svg.addEventListener('pointerleave', () => {
            t.hide();
            if (at >= 0) bars[at]!.removeAttribute('class');
        });
        let armed = -1;
        svg.addEventListener('click', ((e: PointerEvent) => {
            const i = Math.max(0, Math.min(items.length - 1, index(e)));
            // On a touch screen the first tap shows which bar it is and the second opens it.
            if (e.pointerType === 'touch' && armed !== i) {
                armed = i;
                pick(i);
                return;
            }
            open(items[i]!.id);
        }) as EventListener);
        svg.addEventListener('keydown', ((e: KeyboardEvent) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault();
                pick(at + (e.key === 'ArrowRight' ? 1 : -1));
            } else if (e.key === 'Enter' && at >= 0) open(items[at]!.id);
        }) as EventListener);
    });
}

// ── distribution ───────────────────────────────────────────────────────────────────

/** How many trades ended at each multiple of the money risked. */
export function histogram(host: HTMLElement, values: number[]): void {
    host.classList.add('plot');
    host.replaceChildren();
    const holder = document.createElement('div');
    host.append(holder);
    const t = tip(host);
    const step = 0.5;
    const lo = -3;
    const hi = 5;
    const n = (hi - lo) / step + 2;
    const bins = new Array<number>(n).fill(0);
    for (const v of values) bins[v < lo ? 0 : v >= hi ? n - 1 : 1 + Math.floor((v - lo) / step)]!++;
    const max = Math.max(1, ...bins);
    const name = (i: number): string => (i === 0 ? `Below ${lo} R` : i === n - 1 ? `${hi} R or more` : `${lo + (i - 1) * step} to ${lo + i * step} R`).replace(/-/g, '−');
    responsive(host, (w) => {
        const h = 150;
        const left = 34;
        const slot = (w - left) / n;
        const Y = (v: number): number => 8 + (1 - v / max) * (h - 28);
        const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': 'Number of trades by result, in multiples of the money risked' });
        for (const v of ticks(0, max, 3)) {
            if (!Number.isInteger(v)) continue;
            svg.append(el('line', { x1: left, x2: w, y1: Y(v), y2: Y(v), stroke: COLORS.grid }));
            svg.append(el('text', { x: left - 6, y: Y(v) + 3.5, 'text-anchor': 'end', class: 'ax' }, String(v)));
        }
        bins.forEach((c, i) => {
            const x = left + i * slot;
            const gain = i > 0 && lo + (i - 1) * step >= 0;
            if (c) svg.append(el('rect', { x: x + 1, y: Y(c), width: Math.max(1, Math.min(24, slot - 2)), height: h - 20 - Y(c), fill: gain ? COLORS.up : COLORS.down, rx: 2 }));
            const edge = lo + (i - 1) * step;
            if (i > 0 && Number.isInteger(edge)) svg.append(el('text', { x, y: h - 6, 'text-anchor': 'middle', class: 'ax' }, String(edge).replace('-', '−')));
            const hit = el('rect', { x, y: 0, width: slot, height: h, fill: 'transparent' });
            const show = (): void => t.show(x + slot / 2, Math.max(0, Y(c) - 44), `<div><b>${c}</b> trade${c === 1 ? '' : 's'}</div><small>${name(i)}</small>`);
            hit.addEventListener('pointerenter', show);
            hit.addEventListener('pointerdown', show);
            hit.addEventListener('pointerleave', () => t.hide());
            svg.append(hit);
        });
        holder.replaceChildren(svg);
    });
}
