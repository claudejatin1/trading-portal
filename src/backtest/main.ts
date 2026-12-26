import './styles.css';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { PineEngine } from '@luxalgo/vela-pinets';
import type { ScriptRun, ScriptRunResult, StrategyTrade, Vela } from '@luxalgo/vela';
import { DeltaProvider, chartSymbol, isOptionSymbol } from '../deltaProvider';
import { STRATEGIES } from './strategies';
import { computeMetrics, equityCurve, tradePct, type BacktestMetrics, type EquityPoint } from './metrics';

const SOURCE_KEY = 'trading-portal.backtest.source';
const SETTINGS_KEY = 'trading-portal.backtest.settings';

/** Delta Exchange India's REST API (CORS-enabled), then the ChartBE proxy as a backup. `?api=` overrides the proxy. */
const apiBase = (
    new URLSearchParams(location.search).get('api') ||
    (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
    'https://chartbe.onrender.com'
).replace(/\/$/, '');

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const sourceEl = $<HTMLTextAreaElement>('#source');
const exampleEl = $<HTMLSelectElement>('#example');
const runBtn = $<HTMLButtonElement>('#run');
const statusEl = $<HTMLDivElement>('#status');
const capitalEl = $<HTMLInputElement>('#capital');
const qtyPctEl = $<HTMLInputElement>('#qtyPct');
const commissionEl = $<HTMLInputElement>('#commission');
const barsEl = $<HTMLSelectElement>('#bars');
const pane = (name: string) => $<HTMLDivElement>(`[data-pane="${name}"]`);

const ideaEl = $<HTMLParagraphElement>('#idea');
const compareBtn = $<HTMLButtonElement>('#compare');
{
    const api = new URLSearchParams(location.search).get('api');
    $<HTMLAnchorElement>('.bt-back').href = api ? `../?api=${encodeURIComponent(api)}` : '../';
}

// ── editor + settings ──────────────────────────────────────────────────────────────

for (const [i, ex] of STRATEGIES.entries()) exampleEl.add(new Option(`${i + 1}. ${ex.name}`, String(i)));
const describeStrategy = (ex: (typeof STRATEGIES)[number]) => `${ex.idea}\nTested on 15m when added: ${ex.tested}`;
function loadStrategy(i: number): void {
    const ex = STRATEGIES[i];
    if (!ex) return;
    sourceEl.value = ex.source;
    localStorage.setItem(SOURCE_KEY, sourceEl.value);
    ideaEl.textContent = describeStrategy(ex);
}
exampleEl.addEventListener('change', () => {
    const i = Number(exampleEl.value);
    if (exampleEl.value === '' || !STRATEGIES[i]) return;
    loadStrategy(i);
    exampleEl.value = '';
    void runBacktest();
});
sourceEl.value = localStorage.getItem(SOURCE_KEY) ?? STRATEGIES[0]!.source;
{
    const ex = STRATEGIES.find((x) => x.source === sourceEl.value);
    ideaEl.textContent = ex ? describeStrategy(ex) : '';
}
sourceEl.addEventListener('input', () => {
    localStorage.setItem(SOURCE_KEY, sourceEl.value);
    ideaEl.textContent = '';
});
sourceEl.addEventListener('keydown', (e) => {
    // Keep chart shortcuts (symbol search on letters, etc.) from firing while typing.
    e.stopPropagation();
    if (e.key === 'Tab') {
        e.preventDefault();
        sourceEl.setRangeText('    ', sourceEl.selectionStart, sourceEl.selectionEnd, 'end');
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        void runBacktest();
    }
});

const settingInputs = { capital: capitalEl, qtyPct: qtyPctEl, commission: commissionEl, bars: barsEl };
try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Record<string, string>;
    for (const [k, el] of Object.entries(settingInputs)) if (saved[k] != null) el.value = saved[k]!;
} catch {
    /* ignore a corrupt entry */
}
for (const el of Object.values(settingInputs)) {
    el.addEventListener('change', () =>
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.fromEntries(Object.entries(settingInputs).map(([k, e]) => [k, e.value])))),
    );
    el.addEventListener('keydown', (e) => e.stopPropagation());
}

function setStatus(text: string, kind: '' | 'ok' | 'error' = '') {
    statusEl.textContent = text;
    statusEl.className = `bt-status ${kind}`;
}

/** Declaration-prop overrides from the settings fields; blank fields keep the script's own values. */
function propOverrides(): Record<string, number | string> {
    const props: Record<string, number | string> = {};
    const n = (el: HTMLInputElement) => (el.value.trim() === '' ? null : Number(el.value));
    const capital = n(capitalEl);
    const qty = n(qtyPctEl);
    const comm = n(commissionEl);
    if (capital != null && Number.isFinite(capital)) props.initial_capital = capital;
    if (qty != null && Number.isFinite(qty)) {
        props.default_qty_type = 'percent_of_equity';
        props.default_qty_value = qty;
    }
    if (comm != null && Number.isFinite(comm)) {
        props.commission_type = 'percent';
        props.commission_value = comm;
    }
    return props;
}

// ── tabs ───────────────────────────────────────────────────────────────────────────

function showTab(tab: string): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>('.bt-tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
    for (const p of document.querySelectorAll<HTMLElement>('.bt-tab')) p.hidden = p.dataset.pane !== tab;
    if (tab === 'equity' && lastEquity) renderEquity(lastEquity, lastMetrics!);
}
for (const btn of document.querySelectorAll<HTMLButtonElement>('.bt-tabs button')) btn.addEventListener('click', () => showTab(btn.dataset.tab!));

// ── chart ──────────────────────────────────────────────────────────────────────────

const delta = new DeltaProvider(['https://api.india.delta.exchange', apiBase + '/delta']);
const engines = { pine: () => new PineEngine() };
let chart: Vela;
/** The chart's symbol without the `delta:` that option contracts carry. */
const marketName = (symbol: string | undefined) => (symbol ?? '').replace(/^delta:/i, '');

async function start(): Promise<void> {
    const bars = Number(barsEl.value) || 35000;
    const markets = await delta.markets();
    const hash = decodeURIComponent(location.hash.slice(1)).toUpperCase();
    // Option contracts, live or expired, are not in the market list: look the one asked for up.
    const option = isOptionSymbol(hash) ? await delta.option(hash).catch(() => null) : null;
    const symbol = option?.symbol ?? [hash, 'BTCUSD'].find((s) => s && markets.some((m) => m.symbol === s)) ?? markets[0]!.symbol;
    const ws = new VelaWorkspace('#chart', {
        layout: false,
        symbol: chartSymbol(symbol),
        timeframe: '15',
        bars,
        theme: 'dark',
        providers: { delta: () => delta },
        engines,
    });
    chart = ws.chart;
    (window as unknown as { chart: Vela }).chart = chart;
}

// ── backtest ───────────────────────────────────────────────────────────────────────

let current: ScriptRunResult | null = null;
let offUpdate: (() => void) | null = null;
let lastTrades: readonly StrategyTrade[] = [];
let lastMetrics: BacktestMetrics | null = null;
let lastEquity: EquityPoint[] | null = null;

async function runBacktest(): Promise<void> {
    const source = sourceEl.value.trim();
    if (!source) return setStatus('The script is empty.', 'error');
    if (!chart) return setStatus('The chart is still loading.', 'error');
    if (!/\bstrategy\s*\(/.test(source)) {
        return setStatus('This script has no strategy(...) declaration. Only strategies place trades: start it with strategy("Name", overlay=true) and use strategy.entry / strategy.close.', 'error');
    }

    runBtn.disabled = true;
    offUpdate?.();
    current?.remove();
    current = null;

    try {
        const bars = Number(barsEl.value) || 35000;
        if (chart.market.bars !== bars) {
            setStatus(`Loading ${bars.toLocaleString()} bars…`);
            await chart.setMarket({ bars });
        }
        await chart.ready();
        setStatus('Compiling and running the strategy…');

        const result = await chart.runScript(source, { language: 'pine', props: propOverrides() });
        if (!result.ok || !result.run) {
            setStatus(`Error: ${result.error?.message ?? 'the script failed to run.'}`, 'error');
            return;
        }
        if (result.run.kind !== 'strategy') {
            result.remove();
            setStatus('This script ran as an indicator, so it placed no trades. Declare it with strategy(...) instead of indicator(...).', 'error');
            return;
        }
        current = result;
        await showRun(result.run);
        // Re-tabulate whenever the strategy recomputes: a new symbol or timeframe from the
        // top bar, an input edited from the legend, or deeper history landing.
        let pending: ScriptRun | null = null;
        offUpdate = result.onUpdate((run) => {
            if (run.cause === 'tick') return;
            const idle = !pending;
            pending = run;
            if (idle)
                setTimeout(() => {
                    const r = pending!;
                    pending = null;
                    void showRun(r);
                }, 150);
        });
    } catch (e) {
        setStatus(`Error: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
        runBtn.disabled = false;
    }
}

async function showRun(run: ScriptRun): Promise<void> {
    const trades = await run.trades();
    const metrics = computeMetrics(run.strategy, trades);
    lastTrades = trades;
    lastMetrics = metrics;
    lastEquity = equityCurve(metrics.initialCapital, trades);
    renderOverview(metrics, run);
    renderTrades(trades);
    if (!pane('equity').hidden) renderEquity(lastEquity, metrics);
    else pane('equity').innerHTML = '';

    const m = chart.market;
    const warn = run.warnings.length ? `\nWarnings: ${run.warnings.map((w) => w.message).join('; ')}` : '';
    setStatus(
        `${run.title}: ${metrics.closedTrades} closed trade${metrics.closedTrades === 1 ? '' : 's'} on ${marketName(m.symbol)} ${tfLabel(m.timeframe)}, ${run.bar + 1} bars.${warn}`,
        metrics.closedTrades || metrics.openTrades ? 'ok' : '',
    );
}

runBtn.addEventListener('click', () => void runBacktest());

// ── compare all ────────────────────────────────────────────────────────────────────

interface CompareRow {
    name: string;
    metrics: BacktestMetrics | null;
    error?: string;
}
let compareRows: CompareRow[] = [];

/** Run every built-in strategy on the loaded candles and tabulate the results. */
async function compareAll(): Promise<CompareRow[]> {
    if (!chart) return [];
    compareBtn.disabled = runBtn.disabled = true;
    compareRows = [];
    showTab('compare');
    try {
        const bars = Number(barsEl.value) || 35000;
        if (chart.market.bars !== bars) {
            setStatus(`Loading ${bars.toLocaleString()} bars…`);
            await chart.setMarket({ bars });
        }
        await chart.ready();
        for (const [i, st] of STRATEGIES.entries()) {
            setStatus(`Comparing: running ${i + 1} of ${STRATEGIES.length}, “${st.name}”…`);
            renderCompare(i);
            const res = await chart.runScript(st.source, { language: 'pine', props: propOverrides() });
            try {
                if (!res.ok || !res.run) compareRows.push({ name: st.name, metrics: null, error: res.error?.message ?? 'failed to run' });
                else compareRows.push({ name: st.name, metrics: computeMetrics(res.run.strategy, await res.run.trades()) });
            } finally {
                res.remove();
            }
        }
        renderCompare();
        const m = chart.market;
        const wins = compareRows.filter((r) => (r.metrics?.netPnl ?? 0) > 0).length;
        setStatus(`Compared ${STRATEGIES.length} strategies on ${marketName(m.symbol)} ${tfLabel(m.timeframe)}: ${wins} profitable. Click a row to load it.`, 'ok');
    } catch (e) {
        setStatus(`Error: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
        compareBtn.disabled = runBtn.disabled = false;
    }
    return compareRows;
}

function renderCompare(running?: number): void {
    const rows = STRATEGIES.map((st, i) => {
        const r = compareRows[i];
        const m = r?.metrics;
        if (!r) return `<tr><td>${i + 1}</td><td>${esc(st.name)}</td><td colspan="7" class="bt-muted">${i === running ? 'Running…' : 'Waiting'}</td></tr>`;
        if (!m) return `<tr data-s="${i}"><td>${i + 1}</td><td>${esc(st.name)}</td><td colspan="7" class="neg">${esc(r.error ?? 'error')}</td></tr>`;
        return `<tr data-s="${i}">
            <td>${i + 1}</td><td>${esc(st.name)}</td>
            <td class="${signed(m.roiPct)}">${pct(m.roiPct)}</td>
            <td class="${signed(m.netPnl)}">${money(m.netPnl)}</td>
            <td>${m.closedTrades}</td>
            <td>${pct(m.winRate)}</td>
            <td class="${m.profitFactor >= 1 ? 'pos' : 'neg'}">${fmtNum(m.profitFactor, 2)}</td>
            <td class="neg">${m.maxDrawdownPct != null ? pct(m.maxDrawdownPct) : money(m.maxDrawdown)}</td>
            <td class="${signed(m.buyHoldPct ?? 0)}">${m.buyHoldPct != null ? pct(m.buyHoldPct) : '—'}</td>
        </tr>`;
    });
    pane('compare').innerHTML = `<table class="bt-table bt-compare">
        <thead><tr><th>#</th><th>Strategy</th><th>ROI</th><th>Net profit</th><th>Trades</th><th>Win rate</th><th>Profit factor</th><th>Max DD</th><th>Buy &amp; hold</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table>
        <p class="bt-note">Each strategy runs on the candles loaded on the chart (symbol, timeframe and history from the settings). Click a row to load and chart it.</p>`;
}

compareBtn.addEventListener('click', () => void compareAll());
pane('compare').addEventListener('click', (e) => {
    const tr = (e.target as HTMLElement).closest<HTMLTableRowElement>('tr[data-s]');
    if (!tr) return;
    loadStrategy(Number(tr.dataset.s));
    showTab('overview');
    void runBacktest();
});
(window as unknown as { compareAll: typeof compareAll }).compareAll = compareAll;

// ── rendering ──────────────────────────────────────────────────────────────────────

const money = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (v: number) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`;
const signed = (v: number) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const fmtNum = (v: number | undefined, d = 2) => (v == null || !Number.isFinite(v) ? (v === Infinity ? '∞' : '—') : v.toFixed(d));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function fmtTime(ms: number): string {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDuration(ms: number): string {
    if (!ms) return '—';
    const m = Math.round(ms / 60000);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 48) return `${h}h ${m % 60}m`;
    return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function tfMs(tf: string | undefined): number {
    if (!tf) return 60_000;
    const t = tf.toUpperCase();
    if (/^\d+$/.test(t)) return Number(t) * 60_000;
    const n = Number(t.slice(0, -1)) || 1;
    if (t.endsWith('D')) return n * 86_400_000;
    if (t.endsWith('W')) return n * 604_800_000;
    return 60_000;
}

function tfLabel(tf: string | undefined): string {
    if (!tf) return '';
    if (/^\d+$/.test(tf)) return Number(tf) % 60 === 0 ? `${Number(tf) / 60}h` : `${tf}m`;
    return tf;
}

function renderOverview(m: BacktestMetrics, run: ScriptRun): void {
    const kpi = (k: string, v: string, cls = '', sub = '') =>
        `<div class="bt-kpi"><div class="k">${k}</div><div class="v ${cls}">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
    const row = (k: string, v: string, cls = '') => `<div><span>${k}</span><span class="${cls}">${v}</span></div>`;

    if (!m.closedTrades && !m.openTrades) {
        pane('overview').innerHTML = `<p class="bt-empty">“${esc(run.title)}” ran over ${run.bar + 1} bars but placed no trades. Check its entry conditions, or load more history.</p>`;
        return;
    }

    pane('overview').innerHTML = `
        <div class="bt-kpis">
            ${kpi('ROI (net profit)', pct(m.roiPct), signed(m.roiPct), money(m.netPnl))}
            ${kpi('Win rate', pct(m.winRate), '', `${m.wins} won / ${m.losses} lost`)}
            ${kpi('Total closed trades', String(m.closedTrades), '', m.openTrades ? `${m.openTrades} still open` : '')}
            ${kpi('Profit factor', fmtNum(m.profitFactor, 3), m.profitFactor >= 1 ? 'pos' : 'neg')}
            ${kpi('Max drawdown', m.maxDrawdownPct != null ? pct(m.maxDrawdownPct) : money(m.maxDrawdown), 'neg', m.maxDrawdownPct != null ? money(m.maxDrawdown) : '')}
            ${kpi('Avg trade', money(m.avgTrade), signed(m.avgTrade), pct(m.avgTradePct))}
        </div>
        <div class="bt-stats">
            ${row('Initial capital', money(m.initialCapital))}
            ${row('Final equity', money(m.finalEquity))}
            ${row('Net profit', money(m.netPnl), signed(m.netPnl))}
            ${row('Open P&amp;L', money(m.openPnl), signed(m.openPnl))}
            ${row('Gross profit', money(m.grossProfit), 'pos')}
            ${row('Gross loss', money(-m.grossLoss), m.grossLoss ? 'neg' : '')}
            ${row('Buy &amp; hold return', m.buyHoldPct != null ? pct(m.buyHoldPct) : '—', signed(m.buyHoldPct ?? 0))}
            ${row('Commission paid', money(m.commission))}
            ${row('Avg winning trade', money(m.avgWin), 'pos')}
            ${row('Avg losing trade', money(m.avgLoss), m.avgLoss ? 'neg' : '')}
            ${row('Ratio avg win / avg loss', fmtNum(m.winLossRatio, 3))}
            ${row('Largest win', money(m.largestWin), 'pos')}
            ${row('Largest loss', money(m.largestLoss), m.largestLoss ? 'neg' : '')}
            ${row('Max consecutive wins', String(m.maxConsecWins))}
            ${row('Max consecutive losses', String(m.maxConsecLosses))}
            ${row('Avg time in trade', fmtDuration(m.avgDurationMs))}
            ${row('Long trades (win rate)', `${m.long.trades} (${pct(m.long.winRate)})`)}
            ${row('Long net profit', money(m.long.netPnl), signed(m.long.netPnl))}
            ${row('Short trades (win rate)', `${m.short.trades} (${pct(m.short.winRate)})`)}
            ${row('Short net profit', money(m.short.netPnl), signed(m.short.netPnl))}
            ${row('Sharpe ratio', fmtNum(m.sharpe, 3))}
            ${row('Sortino ratio', fmtNum(m.sortino, 3))}
            ${row('CAGR', m.cagr != null && Number.isFinite(m.cagr) ? pct(m.cagr) : '—')}
            ${row('Period', m.firstTime != null ? `${fmtTime(m.firstTime).slice(0, 10)} → ${fmtTime(m.lastTime!).slice(0, 10)}` : '—')}
        </div>
        ${marginNote(lastTrades)}
        <p class="bt-note">Results are simulated on the loaded candles with orders filled at bar prices, like TradingView's Strategy Tester. Past results do not guarantee future returns.</p>`;
}

function marginNote(trades: readonly StrategyTrade[]): string {
    const n = trades.filter((t) => t.exit?.comment === 'Margin call').length;
    if (!n) return '';
    return `<p class="bt-note neg">${n} trade${n === 1 ? ' was' : 's were'} partly closed by a margin call: the position needed more margin than the account had (as in TradingView). Lower the order size below 100% of equity, or set margin_long / margin_short in strategy().</p>`;
}

function renderTrades(trades: readonly StrategyTrade[]): void {
    if (!trades.length) {
        pane('trades').innerHTML = '<p class="bt-empty">No trades.</p>';
        return;
    }
    let cum = 0;
    const rows = trades.map((t, i) => {
        const p = t.pnl ?? 0;
        if (!t.open) cum += p;
        return `<tr data-i="${i}">
            <td>${i + 1}</td>
            <td class="bt-side-${t.side}">${t.side === 'long' ? 'Long' : 'Short'}${t.open ? ' (open)' : ''}</td>
            <td>${esc(t.entry.id)}${t.exit ? ` → ${esc(t.exit.comment || t.exit.id)}` : ''}</td>
            <td>${fmtTime(t.entry.time)}</td>
            <td>${t.entry.price.toLocaleString(undefined, { maximumFractionDigits: 8 })}</td>
            <td>${t.exit ? fmtTime(t.exit.time) : '—'}</td>
            <td>${t.exit ? t.exit.price.toLocaleString(undefined, { maximumFractionDigits: 8 }) : '—'}</td>
            <td>${t.qty.toLocaleString(undefined, { maximumFractionDigits: 6 })}</td>
            <td class="${signed(p)}">${t.pnl != null ? money(p) : '—'}</td>
            <td class="${signed(p)}">${t.pnl != null ? pct(tradePct(t)) : '—'}</td>
            <td class="${signed(cum)}">${t.open ? '—' : money(cum)}</td>
        </tr>`;
    });
    pane('trades').innerHTML = `<table class="bt-table">
        <thead><tr><th>#</th><th>Side</th><th>Signal</th><th>Entry time</th><th>Entry price</th><th>Exit time</th><th>Exit price</th><th>Qty</th><th>P&amp;L</th><th>P&amp;L %</th><th>Cum. P&amp;L</th></tr></thead>
        <tbody>${rows.join('')}</tbody></table>`;
}

// Click a trade to frame it on the chart.
pane('trades').addEventListener('click', (e) => {
    const tr = (e.target as HTMLElement).closest<HTMLTableRowElement>('tr[data-i]');
    const t = tr && lastTrades[Number(tr.dataset.i)];
    if (!t) return;
    const bar = tfMs(chart.market.timeframe);
    const end = t.exit?.time ?? t.entry.time;
    const pad = Math.max(end - t.entry.time, bar * 40);
    chart.setVisibleRange({ from: t.entry.time - pad, to: end + pad });
});

function renderEquity(pts: EquityPoint[], m: BacktestMetrics): void {
    const el = pane('equity');
    if (pts.length < 2) {
        el.innerHTML = '<p class="bt-empty">The equity curve needs at least one closed trade.</p>';
        return;
    }
    const W = Math.max(el.clientWidth - 28, 300);
    const H = Math.max(el.clientHeight - 24, 180);
    const L = 70;
    const R = 10;
    const T = 10;
    const B = 22;
    const t0 = pts[0]!.time;
    const t1 = pts[pts.length - 1]!.time;
    const vals = pts.map((p) => p.equity).concat(m.initialCapital);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi === lo) hi = lo + 1;
    const padV = (hi - lo) * 0.06;
    lo -= padV;
    hi += padV;
    const x = (t: number) => L + ((t - t0) / Math.max(t1 - t0, 1)) * (W - L - R);
    const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.time).toFixed(1)},${y(p.equity).toFixed(1)}`).join('');
    const base = y(m.initialCapital);
    const up = pts[pts.length - 1]!.equity >= m.initialCapital;
    const color = up ? '#089981' : '#f23645';
    const ticks = [hi - padV, (hi + lo) / 2, lo + padV];
    el.innerHTML = `<div class="bt-equity"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Equity curve">
        <defs><linearGradient id="eqfill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
        ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#1e222d"/><text x="${L - 6}" y="${y(v) + 4}" fill="#868993" font-size="11" text-anchor="end">${money(v)}</text>`).join('')}
        <line x1="${L}" x2="${W - R}" y1="${base}" y2="${base}" stroke="#5d606b" stroke-dasharray="4 4"/>
        <path d="${line}L${x(t1)},${H - B}L${x(t0)},${H - B}Z" fill="url(#eqfill)"/>
        <path d="${line}" fill="none" stroke="${color}" stroke-width="1.8"/>
        <text x="${L}" y="${H - 6}" fill="#868993" font-size="11">${fmtTime(t0).slice(0, 10)}</text>
        <text x="${W - R}" y="${H - 6}" fill="#868993" font-size="11" text-anchor="end">${fmtTime(t1).slice(0, 10)}</text>
    </svg></div>`;
}

start()
    .then(() => chart.ready())
    .then(() => runBacktest())
    .catch((e) => setStatus(`Could not reach the Delta Exchange API (${e instanceof Error ? e.message : String(e)}). Check your connection and reload.`, 'error'));
