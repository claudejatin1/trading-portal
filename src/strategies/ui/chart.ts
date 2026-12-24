/**
 * The price chart: the portal's own Vela chart fed with the candles that were tested, plus a layer
 * for entries, exits, stops, targets, ATR bands and the strategy's lines.
 */
import { Vela, type OHLCV } from '@luxalgo/vela';
import { registerNativeIndicator, registerRendererLayer, type NativeIndicatorContext, type RendererLayerArgs } from '@luxalgo/vela/plugin';
import type { FullResult, Line } from '../worker';
import type { Trade } from '../core/engine';
import { SERIES } from './plots';

const LAYER = 'strategy-trades';
const OSC = 'strategy-indicator';
const UP = '#26a69a';
const DOWN = '#ef5350';
/** Candles kept on the chart at once. Jumping to an older trade loads the stretch around it. */
const WINDOW = 4000;

interface View {
    r: FullResult;
    /** Index in the full data of the chart's first candle. */
    offset: number;
    selected: number;
    show: { trades: boolean; lines: boolean; bands: boolean };
    bandX: number;
}

let view: View | null = null;
let hits: { x: number; y: number; trade: number }[] = [];
let version = 0;

function drawLine(ctx: CanvasRenderingContext2D, a: RendererLayerArgs, data: Float64Array, offset: number, color: string, from: number, to: number, o: { dash?: number[]; width?: number; step?: boolean } = {}): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = o.width ?? 1.5;
    ctx.setLineDash(o.dash ?? []);
    ctx.beginPath();
    let pen = false;
    let last = NaN;
    for (let i = from; i <= to; i++) {
        const v = data[offset + i]!;
        if (!(v === v)) {
            pen = false;
            continue;
        }
        const x = a.coords.logicalToX(i);
        const y = a.coords.priceToY(v, a.scale, a.bounds);
        if (!pen) ctx.moveTo(x, y);
        else {
            // A level that jumps (a new day, a new swing) starts a new line instead of a long slope.
            if (o.step && Math.abs(v - last) > 0) ctx.lineTo(x, a.coords.priceToY(last, a.scale, a.bounds));
            ctx.lineTo(x, y);
        }
        pen = true;
        last = v;
    }
    ctx.stroke();
    ctx.setLineDash([]);
}

function label(ctx: CanvasRenderingContext2D, a: RendererLayerArgs, text: string, x: number, y: number, color: string): void {
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const w = ctx.measureText(text).width + 10;
    const lx = Math.max(2, Math.min(a.coords.width - w - 2, x));
    const ly = Math.max(a.bounds.top + 9, Math.min(a.bounds.top + a.bounds.height - 9, y));
    ctx.fillStyle = '#0b0e14';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(lx, ly - 9, w, 18, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#d1d4dc';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(text, lx + 5, ly + 0.5);
}

function paint(canvas: HTMLCanvasElement, a: RendererLayerArgs): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = a.coords.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hits = [];
    if (!view || !a.bars.length) return;
    const { r, offset, show, selected } = view;
    // While new candles are loading the chart still shows the old ones: draw nothing until they match.
    if (a.bars[0]!.time !== r.bars.time[offset]) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, a.bounds.top, a.coords.width, a.bounds.height);
    ctx.clip();
    const vis = a.coords.visibleLogicalRange();
    const from = Math.max(0, Math.floor(vis.from) - 1);
    const to = Math.min(a.bars.length - 1, Math.ceil(vis.to) + 1);
    const px = a.coords.pxPerBar();
    const Y = (p: number): number => a.coords.priceToY(p, a.scale, a.bounds);

    if (show.bands) {
        const up = new Float64Array(r.bars.n).fill(NaN);
        const dn = new Float64Array(r.bars.n).fill(NaN);
        for (let i = from; i <= to; i++) {
            const k = offset + i;
            up[k] = r.bars.close[k]! + view.bandX * r.atr[k]!;
            dn[k] = r.bars.close[k]! - view.bandX * r.atr[k]!;
        }
        drawLine(ctx, a, up, offset, '#7d8494', from, to, { width: 1, dash: [3, 3] });
        drawLine(ctx, a, dn, offset, '#7d8494', from, to, { width: 1, dash: [3, 3] });
    }
    if (show.lines) r.lines.forEach((l: Line, i) => drawLine(ctx, a, l.data, offset, SERIES[i % SERIES.length]!, from, to));

    if (show.trades) {
        if (px > 2.5) {
            drawLine(ctx, a, r.stopLine, offset, DOWN, from, to, { width: 1.5, step: true });
            drawLine(ctx, a, r.targetLine, offset, UP, from, to, { width: 1.5, step: true });
        }
        const size = Math.max(4, Math.min(8, px * 0.9));
        // Trades are in time order, so only the ones on screen are visited.
        let k = 0;
        let hi = r.trades.length;
        while (k < hi) {
            const mid = (k + hi) >> 1;
            if (r.trades[mid]!.exitIdx < offset + from) k = mid + 1;
            else hi = mid;
        }
        for (; k < r.trades.length; k++) {
            const t = r.trades[k]!;
            if (t.entryIdx > offset + to) break;
            const x1 = a.coords.logicalToX(t.entryIdx - offset);
            const x2 = a.coords.logicalToX(t.exitIdx - offset);
            const on = k === selected;
            if (on) {
                const w = Math.max(3, x2 - x1);
                const box = (p: number, c: string): void => {
                    if (!(p === p)) return;
                    ctx.fillStyle = c;
                    ctx.globalAlpha = 0.14;
                    ctx.fillRect(x1, Math.min(Y(t.entry), Y(p)), w, Math.abs(Y(t.entry) - Y(p)));
                    ctx.globalAlpha = 1;
                };
                box(t.stop, DOWN);
                box(t.target, UP);
            }
            if (on || px > 3) {
                ctx.strokeStyle = t.net > 0 ? UP : DOWN;
                ctx.lineWidth = on ? 2 : 1;
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(x1, Y(t.entry));
                ctx.lineTo(x2, Y(t.exit));
                ctx.stroke();
                ctx.setLineDash([]);
            }
            // Entry: a triangle under a buy, over a sell.
            const bar = r.bars;
            const ey = t.side > 0 ? Y(bar.low[t.entryIdx]!) + size + 3 : Y(bar.high[t.entryIdx]!) - size - 3;
            ctx.fillStyle = t.side > 0 ? '#4c8dff' : '#d98a00';
            ctx.beginPath();
            ctx.moveTo(x1, ey - t.side * size);
            ctx.lineTo(x1 - size * 0.9, ey + t.side * size * 0.6);
            ctx.lineTo(x1 + size * 0.9, ey + t.side * size * 0.6);
            ctx.closePath();
            ctx.fill();
            // Exit: a dot at the exit price, green for a gain and red for a loss.
            ctx.fillStyle = t.net > 0 ? UP : DOWN;
            ctx.strokeStyle = '#0b0e14';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(x2, Y(t.exit), size * 0.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            hits.push({ x: x1, y: ey, trade: k }, { x: x2, y: Y(t.exit), trade: k });
        }
        const t = r.trades[selected];
        if (t && t.exitIdx >= offset + from && t.entryIdx <= offset + to) {
            const x1 = a.coords.logicalToX(t.entryIdx - offset);
            const x2 = a.coords.logicalToX(t.exitIdx - offset);
            const p = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: 6 });
            const right = Math.max(x1, x2) + 8;
            label(ctx, a, `${t.side > 0 ? 'Buy' : 'Sell'} ${p(t.entry)}`, x1 - 90, Y(t.entry), t.side > 0 ? '#4c8dff' : '#d98a00');
            // Labels that would sit on top of each other are pushed apart.
            const marks: [string, number, string][] = [];
            if (t.stop === t.stop) marks.push([`Stop ${p(t.stop)}`, Y(t.stop), DOWN]);
            if (t.target === t.target) marks.push([`Target ${p(t.target)}`, Y(t.target), UP]);
            marks.push([`Exit ${p(t.exit)}`, Y(t.exit), t.net > 0 ? UP : DOWN]);
            marks.sort((m, n) => m[1] - n[1]);
            for (let i = 1; i < marks.length; i++) if (marks[i]![1] - marks[i - 1]![1] < 20) marks[i]![1] = marks[i - 1]![1] + 20;
            for (const [text, y, c] of marks) label(ctx, a, text, right, y, c);
        }
    }
    ctx.restore();
}

registerRendererLayer({
    id: LAYER,
    placement: 'top',
    create: () => {
        let canvas: HTMLCanvasElement | null = null;
        return {
            mount: (c) => void (canvas = c),
            render: (args) => {
                if (canvas) paint(canvas, args);
            },
        };
    },
});

/** The indicator pane under the price, for RSI, ADX and the like. */
registerNativeIndicator({
    type: OSC,
    title: 'Indicator',
    paneHint: 'new',
    overlay: false,
    catalog: false,
    inputsSchema: () => [],
    defaultInputs: () => ({}),
    create: () => {
        let ctx: NativeIndicatorContext | null = null;
        const draw = (): void => {
            const bars = ctx?.bars();
            if (!ctx || !view || !bars?.length || bars[0]!.time !== view.r.bars.time[view.offset]) return;
            const { r, offset } = view;
            ctx.emit({
                title: r.osc.map((o) => o.title).join(', ') || 'Indicator',
                series: r.osc.map((o, i) => ({
                    id: `osc-${i}`,
                    title: o.title,
                    paneId: '',
                    kind: 'line' as const,
                    points: bars.map((b, j) => {
                        const v = o.data[offset + j]!;
                        return { time: b.time, value: Number.isFinite(v) ? v : null };
                    }),
                    style: { color: SERIES[i % SERIES.length]!, width: 1.5, lineStyle: 'solid' as const },
                })),
                priceLines: marks.map((m, i) => ({ id: `mark-${i}`, paneId: '', price: m, color: '#3a4356', lineStyle: 'dashed' as const, width: 1 })),
            });
        };
        return {
            start: (c) => {
                ctx = c;
                draw();
            },
            onBars: draw,
            onViewport: () => {},
            setInputs: draw,
            suspend: () => {},
            resume: draw,
            stop: () => void (ctx = null),
        };
    },
});
let marks: number[] = [];

export class TradeChart {
    private chart: Vela | null = null;
    private osc: { remove(): void } | null = null;
    private readonly show = { trades: true, lines: true, bands: false };
    private selected = -1;
    private symbol = '';
    private readonly host: HTMLElement;
    /** Called when a trade's marker is pressed. */
    onPick: (trade: number) => void = () => {};

    constructor(host: HTMLElement) {
        this.host = host;
        host.addEventListener('click', (e) => {
            const box = host.getBoundingClientRect();
            const x = e.clientX - box.left;
            const y = e.clientY - box.top;
            let best = -1;
            let near = 18;
            for (const h of hits) {
                const d = Math.hypot(h.x - x, h.y - y);
                if (d < near) {
                    near = d;
                    best = h.trade;
                }
            }
            if (best >= 0) this.onPick(best);
        });
    }

    private rows(r: FullResult, from: number, to: number): OHLCV[] {
        const b = r.bars;
        const out: OHLCV[] = [];
        for (let i = from; i < to; i++) out.push({ time: b.time[i]!, open: b.open[i]!, high: b.high[i]!, low: b.low[i]!, close: b.close[i]!, volume: b.volume[i]! });
        return out;
    }

    /** Show a finished backtest, opening on its most recent candles. */
    async load(r: FullResult, o: { symbol: string; marks: number[]; bandX: number }): Promise<void> {
        marks = o.marks;
        this.symbol = o.symbol;
        this.selected = -1;
        const n = r.bars.n;
        await this.window(r, Math.max(0, n - WINDOW), n, o.bandX, [Math.max(0, n - this.fit()), n - 1]);
    }

    /** Candles that fit comfortably at the current width. */
    private fit(): number {
        return Math.max(60, Math.min(220, Math.round(this.host.clientWidth / 6)));
    }

    private async window(r: FullResult, from: number, to: number, bandX: number, see: [number, number]): Promise<void> {
        view = { r, offset: from, selected: this.selected, show: this.show, bandX };
        const data = this.rows(r, from, to);
        const visibleRange = { from: r.bars.time[see[0]]!, to: r.bars.time[Math.min(see[1], r.bars.n - 1)]! };
        const timeframe = String(r.bars.tf);
        if (!this.chart) {
            this.chart = new Vela(this.host, { data, symbol: this.symbol, timeframe, visibleRange, live: false, theme: 'dark', drawings: { toolbar: false }, volume: true, currentPriceLine: false, animations: { intro: false } });
            this.chart.renderer.set('timezone', 'Asia/Kolkata');
        } else await this.chart.setMarket({ data, symbol: this.symbol, timeframe, visibleRange, force: true });
        await this.chart.ready().catch(() => {});
        if (r.osc.length && !this.osc) this.osc = this.chart.addNativeIndicator(OSC);
        if (!r.osc.length && this.osc) {
            this.osc.remove();
            this.osc = null;
        }
        this.redraw();
    }

    /** Bring a trade into view and mark its entry, exit, stop and target. */
    async focus(i: number): Promise<void> {
        if (!view) return;
        const r = view.r;
        const t: Trade | undefined = r.trades[i];
        this.selected = t ? i : -1;
        view.selected = this.selected;
        if (!t) return this.redraw();
        const span = Math.max(24, t.exitIdx - t.entryIdx);
        const pad = Math.max(16, Math.min(80, Math.round(span * 0.6)));
        const see: [number, number] = [Math.max(0, t.entryIdx - pad), Math.min(r.bars.n - 1, t.exitIdx + pad)];
        const end = view.offset + (this.chart ? Math.min(WINDOW, r.bars.n - view.offset) : 0);
        if (see[0] < view.offset || see[1] >= end) {
            const from = Math.max(0, Math.min(r.bars.n - WINDOW, Math.round((see[0] + see[1]) / 2 - WINDOW / 2)));
            await this.window(r, from, Math.min(r.bars.n, from + WINDOW), view.bandX, see);
        } else this.chart?.setVisibleRange({ from: r.bars.time[see[0]]!, to: r.bars.time[see[1]]! });
        this.redraw();
    }

    toggle(what: 'trades' | 'lines' | 'bands', on: boolean): void {
        this.show[what] = on;
        this.redraw();
    }

    redraw(): void {
        this.chart?.renderer.setLayerData(LAYER, ++version);
    }

    resize(): void {
        this.chart?.resize();
    }

    destroy(): void {
        this.chart?.destroy();
        this.chart = null;
        this.osc = null;
        view = null;
        hits = [];
    }
}
