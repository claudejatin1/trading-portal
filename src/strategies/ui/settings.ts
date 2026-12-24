/** The settings form on the backtest page. */
import { higherOptions, withTimeframe, type StrategyConfig } from '../core/config';
import { hasTarget, lossFactor, num, riskLabels } from '../core/describe';
import { SESSIONS, TIMEFRAMES, clock, parseClock, tfLabel, type Charges, type SessionId } from '../core/markets';
import type { StrategyDef } from '../core/types';
import type { SizingMode } from '../core/engine';
import { canBuild, exchange, marketLabel, money, pairSymbol, setMoney, setPair, state } from '../store';
import { esc, isoDay } from './dom';

export interface Range {
    from?: number;
    to?: number;
}

const field = (label: string, control: string, hint = '', wide = false): string => `<label class="f${wide ? ' wide-f' : ''}"><span>${label}</span>${control}${hint ? `<small>${hint}</small>` : ''}</label>`;
const numBox = (k: string, v: number, o: { min?: number; max?: number; step?: number } = {}): string => `<input type="number" inputmode="decimal" data-k="${k}" value="${Number(v.toFixed(6))}" step="${o.step ?? 'any'}"${o.min != null ? ` min="${o.min}"` : ''}${o.max != null ? ` max="${o.max}"` : ''}>`;
const timeBox = (k: string, v: number): string => `<input type="time" data-k="${k}" value="${clock(v)}">`;
const pick = (k: string, v: string, list: [string, string, boolean?][]): string => `<select data-k="${k}">${list.map(([x, t, off]) => `<option value="${esc(x)}"${x === v ? ' selected' : ''}${off ? ' disabled' : ''}>${esc(t)}</option>`).join('')}</select>`;
const group = (title: string, body: string, open: boolean, id: string): string => `<details class="grp" data-g="${id}"${open ? ' open' : ''}><summary>${title}</summary><div class="fs">${body}</div></details>`;

const CHARGES: [keyof Charges, string][] = [
    ['feePct', 'Brokerage or fee, %'],
    ['feeCap', 'Most per order (0 = no limit)'],
    ['taxSellPct', 'STT or CTT on sells, %'],
    ['exchangePct', 'Exchange charge, %'],
    ['sebiPct', 'SEBI fee, %'],
    ['stampBuyPct', 'Stamp duty on buys, %'],
    ['gstPct', 'GST on fees, %'],
    ['slippagePct', 'Slippage, % of price'],
    ['spreadPct', 'Bid-ask gap, % of price'],
];

const SIZE_LABEL: Record<SizingMode, string> = { risk: 'Risk per trade, % of capital', equity: 'Position, % of capital', cash: 'Position, money', qty: 'Quantity' };

export function settingsForm(d: StrategyDef, c: StrategyConfig, range: Range, data: { from: number; to: number } | null, open: Set<string>): string {
    const m = money();
    const ex = exchange();
    const params = d.params
        .map((p) => {
            const v = c.params[p.key]!;
            if (p.kind === 'tf') return field(esc(p.label), pick(`p.${p.key}`, String(v), [...new Set([...higherOptions(c.tf), v])].sort((a, b) => a - b).map((t) => [String(t), tfLabel(t)])));
            if (p.kind === 'clock') return field(`${esc(p.label)} (IST)`, timeBox(`p.${p.key}`, v));
            return field(esc(p.label), numBox(`p.${p.key}`, v, { min: 0, step: p.kind === 'int' ? 1 : p.step }));
        })
        .join('');
    const ses = (Object.entries(SESSIONS) as [SessionId, (typeof SESSIONS)[SessionId]][]).find(([, s]) => s.start === c.start && s.end === c.end)?.[0] ?? 'custom';
    const t = d.target.type;
    const f = c.filters;
    const label = riskLabels(d, c);
    const swap = c.anti === 'swap';
    const loss = lossFactor(d, c);
    const sizeLabel = swap && c.sizing.mode === 'risk' ? 'Risk of the original trade, % of capital' : SIZE_LABEL[c.sizing.mode];
    const sizeHint = !swap || c.sizing.mode !== 'risk' ? '' : `The position is as large as the original’s. ${!hasTarget(d, c) ? 'With no stop-loss, one trade can lose more than this' : loss ? `A stop-loss here costs ${num(loss, 2)} × this` : 'A stop-loss here can cost more or less than this'}`;
    const files = state.series.filter((s) => s.source === 'csv' && s.key !== state.sel.symbol);
    const pairField = !d.pair
        ? ''
        : state.sel.kind === 'csv'
          ? field('Second market', pick('pair', state.pair, [['', files.length ? 'Choose a file' : 'Upload a second file first'], ...files.map((s): [string, string] => [s.key, `${s.symbol}, ${s.bars.tf}m`])]))
          : state.sel.kind === 'delta'
            ? field('Second market', pick('pair', pairSymbol(), [...new Set(['BTCUSD', 'ETHUSD', 'SOLUSD', pairSymbol()])].filter((s) => s !== state.sel.symbol).map((s): [string, string] => [s, s])))
            : '';
    return [
        group('Strategy', params || '<p class="quiet">This strategy has no settings of its own.</p>', open.has('strategy'), 'strategy'),
        group(
            'Timeframe and session',
            field('Timeframe', pick('tf', String(c.tf), TIMEFRAMES.map((x) => [String(x), tfLabel(x) + (x === d.tf ? ' (recommended)' : ''), !!canBuild(x)])), '', true) +
                field('Session', pick('session', ses, [...(Object.entries(SESSIONS) as [string, { label: string; start: number; end: number }][]).map(([k, s]): [string, string] => [k, `${s.label}, ${clock(s.start)} to ${clock(s.end)}`]), ['custom', 'Custom times']]), '', true) +
                field('New trades from (IST)', timeBox('start', c.start)) +
                field('New trades until (IST)', timeBox('end', c.end)) +
                field('Overnight', pick('intraday', c.intraday ? '1' : '0', [['1', 'Close every trade the same day'], ['0', 'Allow trades to run overnight']]), '', true) +
                (c.intraday ? field('Close trades by (IST)', timeBox('exitBy', c.exitBy), ex.always ? '' : `${ex.short}: ${esc(ex.hoursText)}`) : '') +
                (d.sides === 'both' ? field('Direction', pick('sides', c.sides, [['both', 'Buy and sell'], ['long', 'Buy only'], ['short', 'Sell only']])) : ''),
            open.has('session'),
            'session',
        ),
        group(
            'Stop, target and ATR',
            (c.anti ? field('Stop and target', pick('anti', c.anti, [['swap', 'Swap them (exact opposite)'], ['same', 'Keep the original’s distances']]), !swap ? 'Only buy and sell are turned round' : hasTarget(d, c) ? 'The original’s stop-loss is the target here, and its target is the stop-loss' : 'The original’s stop-loss is the target here. It has no target, so there is no stop-loss', true) : '') +
                field('ATR period', numBox('atrLen', c.atrLen, { min: 1, step: 1 })) +
                field(label.stopX, numBox('stopX', c.stopX, { min: 0, step: 0.1 })) +
                (t === 'none' ? '' : field(label.targetX, numBox('targetX', c.targetX, { min: 0, step: 0.1 }), swap ? '0 = no stop-loss' : '0 turns the target off')) +
                (t === 'level' ? field(label.minReward, numBox('minReward', c.minReward, { min: 0, step: 0.1 })) : '') +
                field(label.trailX, numBox('trailX', c.trailX, { min: 0, step: 0.5 }), '0 turns it off') +
                (c.trailX > 0 ? field(label.trailStart, numBox('trailStart', c.trailStart, { min: 0, step: 0.5 })) : '') +
                field('Close after, candles', numBox('limit', c.limit, { min: 0, step: 1 }), '0 means no limit') +
                (d.sides === 'both' ? field('On an opposite signal', pick('opp', c.opp, [['reverse', 'Close and trade the other way'], ['exit', 'Only close'], ['ignore', 'Ignore it']]), '', true) : '') +
                field('ATR bands on the chart, × ATR', numBox('bandX', c.bandX, { min: 0.1, step: 0.5 })),
            open.has('risk'),
            'risk',
        ),
        group(
            'Position size',
            field('Method', pick('size.mode', c.sizing.mode, [['risk', 'Risk a fixed % per trade'], ['equity', '% of capital'], ['cash', 'Fixed money'], ['qty', 'Fixed quantity']]), '', true) +
                field(sizeLabel, numBox('size.value', c.sizing.value, { min: 0 }), sizeHint) +
                field('Largest position, × capital', numBox('size.maxLev', c.sizing.maxLev, { min: 0.1, step: 0.5 }), 'Above 1 uses leverage'),
            open.has('size'),
            'size',
        ),
        group(
            'Extra filters',
            field('Only with the trend of EMA', numBox('f.trend', f.trend, { min: 0, step: 10 }), '0 = off. Try 200') +
                field('Least ADX(14)', numBox('f.adxMin', f.adxMin, { min: 0, step: 1 }), '0 = off. Try 20') +
                field('Least volume, × average', numBox('f.volX', f.volX, { min: 0, step: 0.1 }), '0 = off') +
                field('Largest signal candle, × ATR', numBox('f.maxCandle', f.maxCandle, { min: 0, step: 0.5 }), '0 = off') +
                field('ATR rank from, %', numBox('f.atrLo', f.atrLo, { min: 0, max: 100, step: 5 })) +
                field('ATR rank to, %', numBox('f.atrHi', f.atrHi, { min: 0, max: 100, step: 5 }), '0 to 100 = off'),
            open.has('filters'),
            'filters',
        ),
        group(
            'Market data and capital',
            `<div class="f"><span>Market</span><button type="button" class="btn" data-act="market">${esc(marketLabel())}</button></div>` +
                pairField +
                field('From', `<input type="date" data-k="from" value="${range.from ? isoDay(range.from) : data ? isoDay(data.from) : ''}">`) +
                field('To', `<input type="date" data-k="to" value="${range.to ? isoDay(range.to) : data ? isoDay(data.to) : ''}">`) +
                field(`Starting capital, ${ex.currency}`, numBox('capital', m.capital, { min: 1 })) +
                field('Stop and target in one candle', pick('intrabar', m.intrabar, [['worst', 'Count the stop first (careful)'], ['path', 'Guess the path like TradingView']]), '', true),
            open.has('data'),
            'data',
        ),
        group(
            `Charges, ${esc(ex.short)}`,
            CHARGES.map(([k, label]) => field(label, numBox(`c.${k}`, m.charges[k], { min: 0 }))).join('') + '<button type="button" class="link" data-act="charges">Restore standard charges</button>',
            open.has('charges'),
            'charges',
        ),
    ].join('');
}

/** Apply one changed box. Returns the new configuration, or null when the value can't be used. */
export function applySetting(d: StrategyDef, c: StrategyConfig, range: Range, k: string, raw: string): { cfg: StrategyConfig; redraw: boolean } | null {
    const n = Number(raw);
    const good = raw.trim() !== '' && Number.isFinite(n) && n >= 0;
    if (k === 'from' || k === 'to') {
        const ms = raw ? Date.parse(`${raw}T00:00:00+05:30`) : NaN;
        if (raw && !(ms > 0)) return null;
        range[k] = raw ? (k === 'to' ? ms + 86_400_000 : ms) : undefined;
        return { cfg: c, redraw: false };
    }
    if (k === 'pair') {
        setPair(raw);
        return { cfg: c, redraw: false };
    }
    if (k === 'capital') {
        if (!good || n <= 0) return null;
        setMoney({ capital: n });
        return { cfg: c, redraw: false };
    }
    if (k === 'intrabar') {
        setMoney({ intrabar: raw as 'worst' | 'path' });
        return { cfg: c, redraw: false };
    }
    if (k.startsWith('c.')) {
        if (!good) return null;
        setMoney({ charges: { ...money().charges, [k.slice(2)]: n } });
        return { cfg: c, redraw: false };
    }
    if (k === 'tf') return { cfg: withTimeframe(d, c, n), redraw: true };
    if (k === 'session') {
        if (raw === 'custom') return { cfg: c, redraw: false };
        const s = SESSIONS[raw as SessionId];
        return { cfg: { ...c, start: s.start, end: s.end }, redraw: true };
    }
    if (k === 'start' || k === 'end' || k === 'exitBy') {
        const t = parseClock(raw);
        if (t == null) return null;
        // 00:00 as an end time means midnight at the end of the day.
        return { cfg: { ...c, [k]: k !== 'start' && t === 0 ? 1440 : t }, redraw: k !== 'exitBy' };
    }
    if (k === 'intraday') return { cfg: { ...c, intraday: raw === '1' }, redraw: true };
    if (k === 'sides') return { cfg: { ...c, sides: raw as StrategyConfig['sides'] }, redraw: false };
    if (k === 'anti') return { cfg: { ...c, anti: raw as StrategyConfig['anti'] }, redraw: true };
    if (k === 'opp') return { cfg: { ...c, opp: raw as StrategyConfig['opp'] }, redraw: false };
    if (k === 'size.mode') {
        const mode = raw as SizingMode;
        return { cfg: { ...c, sizing: { ...c.sizing, mode, value: { risk: 1, equity: 100, cash: money().capital, qty: 1 }[mode] } }, redraw: true };
    }
    if (k.startsWith('size.')) return good && n > 0 ? { cfg: { ...c, sizing: { ...c.sizing, [k.slice(5)]: n } }, redraw: false } : null;
    if (k.startsWith('f.')) return good ? { cfg: { ...c, filters: { ...c.filters, [k.slice(2)]: k === 'f.trend' ? Math.round(n) : n } }, redraw: false } : null;
    if (k.startsWith('p.')) {
        const p = d.params.find((x) => x.key === k.slice(2))!;
        let v = n;
        if (p.kind === 'clock') {
            const t = parseClock(raw);
            if (t == null) return null;
            v = t;
        } else if (!good) return null;
        if (p.kind === 'int') v = Math.max(1, Math.round(v));
        return { cfg: { ...c, params: { ...c.params, [p.key]: v } }, redraw: false };
    }
    if (!good) return null;
    if (k === 'atrLen') return { cfg: { ...c, atrLen: Math.max(1, Math.round(n)) }, redraw: false };
    if (k === 'limit') return { cfg: { ...c, limit: Math.round(n) }, redraw: false };
    if (k === 'trailX') return { cfg: { ...c, trailX: n }, redraw: c.trailX > 0 !== n > 0 };
    return { cfg: { ...c, [k]: n }, redraw: false };
}
