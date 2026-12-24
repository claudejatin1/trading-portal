/** The front page: 100 strategies, how each did, and ways to find one. */
import { classify, LIMITS, STATUS, type Status, type Verdict } from '../core/classify';
import { titleOf } from '../core/describe';
import { BLOCKS, SESSIONS, TIMEFRAMES, hoursOn, sessionLabel, tfLabel } from '../core/markets';
import type { Stats } from '../core/metrics';
import { REGIMES, REGIME_IDS, type RegimeId } from '../core/regime';
import type { StrategyDef } from '../core/types';
import { CATEGORIES } from '../defs/index';
import { STRATEGIES, exchange, isSample, marketLabel, resultOf, setupKey, sourceLabel, type StoredResult } from '../store';
import { onRun, run, runAll, stopAll } from '../runAll';
import { $, $$, day, esc, fixed, icon, money as fmtMoney, on, pct, plainPct, tone } from './dom';
import { pickMarket } from './picker';
import { strip } from './plots';
import { carryWay, linkTo, listLink, waysSwitch, type Figure } from './ways';

interface Row {
    d: StrategyDef;
    r: StoredResult | null;
    v: Verdict;
    s: Stats | null;
    /** The same signals traded the other way round. */
    o: Stats | null;
}

type SortKey = 'id' | 'name' | 'cat' | 'tf' | 'ses' | 'winRate' | 'profitFactor' | 'netPct' | 'other' | 'out' | 'maxDDPct' | 'sharpe' | 'expectancyR' | 'trades' | 'status';
/** `wide` columns only show where there is room; they are on each strategy's own page too. */
const COLS: { key: SortKey; label: string; title?: string; num?: boolean; wide?: boolean }[] = [
    { key: 'id', label: 'ID' },
    { key: 'name', label: 'Strategy' },
    { key: 'status', label: 'Status' },
    { key: 'cat', label: 'Category' },
    { key: 'tf', label: 'Timeframe' },
    { key: 'ses', label: 'Session' },
    { key: 'winRate', label: 'Win rate', num: true },
    { key: 'profitFactor', label: 'Profit factor', title: 'Money won divided by money lost', num: true },
    { key: 'netPct', label: 'Net profit', title: 'Whole test, after all charges', num: true },
    { key: 'other', label: '', title: 'Net profit when the same signals are traded the other way round', num: true },
    { key: 'out', label: 'Unseen data', title: 'Return on the last 30% of the test', num: true },
    { key: 'maxDDPct', label: 'Max drawdown', title: 'Deepest fall from a peak', num: true },
    { key: 'sharpe', label: 'Sharpe', title: 'Return for the risk taken, per year', num: true, wide: true },
    { key: 'expectancyR', label: 'Per trade', title: 'Average result as a multiple of the money risked', num: true, wide: true },
    { key: 'trades', label: 'Trades', num: true },
];

const blank = { q: '', tf: '', cat: '', ses: '', status: '', regime: '', pf: '', dd: '' };
const filters = { ...blank };
let sort: { key: SortKey; dir: 1 | -1 } = { key: 'id', dir: 1 };
let more = false;
/** The list shows the anti strategies: every signal traded the other way round. */
let anti = false;
const labelOf = (c: (typeof COLS)[number]): string => (c.key === 'other' ? (anti ? 'Original' : 'Anti') : c.label);

export function filterByRegime(r: RegimeId): void {
    Object.assign(filters, blank, { regime: r });
    more = true;
}

/** How much history the results cover. Smaller candles go back less far. */
function history(tested: Row[]): string {
    const span = (lo: number, hi: number): string => {
        const list = tested.filter((x) => x.d.tf >= lo && x.d.tf <= hi);
        if (!list.length) return '';
        const days = Math.ceil(Math.max(...list.map((x) => (x.s!.to - x.s!.from) / 86_400_000)));
        return days >= 700 ? `${(days / 365).toFixed(1).replace('.0', '')} years` : days >= 350 && days < 380 ? '1 year' : `${days} days`;
    };
    const parts = [[span(60, 1e9), '1h to 4h'], [span(5, 59), '5m to 30m'], [span(1, 4), '1m and 3m']].filter(([s]) => s);
    if (new Set(parts.map(([s]) => s)).size === 1) return `History: ${parts[0]![0]}.`;
    return `History: ${parts.map(([s, t]) => `${s} for ${t}`).join(', ')}.`;
}

const RANK: Record<Status, number> = { high: 3, profitable: 2, under: 1, none: 0 };

function rows(): Row[] {
    return STRATEGIES.map((d) => {
        const r = resultOf(d.id, anti);
        const s = r ? r.summary.all : null;
        let v: Verdict = r ? classify(r.summary) : { status: 'none', why: run.skipped.get(d.id) ?? (anti ? 'Not run the other way round on this market yet' : 'Not run on this market yet') };
        if (v.status === 'none' && r && r.summary.tooSmall > r.summary.all.trades) v = { status: 'none', why: 'The account is too small for the smallest order. Raise the capital on the strategy’s page' };
        const h = hoursOn(exchange(), Date.now());
        if (h && d.start >= h.close) v = { status: 'none', why: `${exchange().short} is closed during this session` };
        const o = resultOf(d.id, !anti)?.summary.all ?? null;
        return { d, r, v, s, o: o?.trades ? o : null };
    });
}

const value = (x: Row, k: SortKey): number | string => {
    const { d, s, v } = x;
    switch (k) {
        case 'id':
            return d.id;
        case 'name':
            return d.name;
        case 'cat':
            return d.cat;
        case 'tf':
            return d.tf;
        case 'ses':
            return d.start * 2000 + d.end;
        case 'status':
            return RANK[v.status];
        case 'other':
            return x.o ? x.o.netPct : NaN;
        case 'out':
            return x.r && x.r.summary.outS.trades ? x.r.summary.outS.netPct : NaN;
        default:
            return s && s.trades ? s[k] : NaN;
    }
};

function visible(all: Row[]): Row[] {
    const q = filters.q.trim().toLowerCase();
    const out = all.filter(({ d, r, v, s }) => {
        if (q && !`${d.id} ${d.name} ${d.cat} ${d.idea}`.toLowerCase().includes(q)) return false;
        if (filters.tf && d.tf !== Number(filters.tf)) return false;
        if (filters.cat && d.cat !== filters.cat) return false;
        if (filters.ses) {
            const b = SESSIONS[filters.ses as keyof typeof SESSIONS];
            if (d.start >= b.end || d.end <= b.start) return false;
        }
        if (filters.status === 'profit' && v.status !== 'profitable' && v.status !== 'high') return false;
        if (filters.status === 'loss' && !(s && s.trades && s.net <= 0)) return false;
        if (filters.status && filters.status !== 'profit' && filters.status !== 'loss' && v.status !== filters.status) return false;
        if (filters.regime) {
            const id = filters.regime as RegimeId;
            const g = r?.summary.regimes[id];
            // Tested: it has to have made money in those conditions. Not tested: it has to be built for them,
            // which an anti strategy never is.
            if (g && g.trades >= 15 ? g.net <= 0 : r || anti ? true : !d.good.includes(id)) return false;
        }
        if (filters.pf && !(s && s.trades && s.profitFactor >= Number(filters.pf))) return false;
        if (filters.dd && !(s && s.trades && s.maxDDPct <= Number(filters.dd))) return false;
        return true;
    });
    return out.sort((a, b) => {
        const x = value(a, sort.key);
        const y = value(b, sort.key);
        if (typeof x === 'string' && typeof y === 'string') return sort.dir * x.localeCompare(y);
        // Strategies without a number always go last.
        const nx = Number.isNaN(x as number);
        const ny = Number.isNaN(y as number);
        if (nx || ny) return nx && ny ? a.d.id.localeCompare(b.d.id) : nx ? 1 : -1;
        return sort.dir * ((x as number) - (y as number)) || a.d.id.localeCompare(b.d.id);
    });
}

export const chip = (v: Verdict): string => `<span class="chip ${v.status}" title="${esc(v.why)}">${STATUS[v.status].label}</span>`;

/** "5m", or "5m + 15m" for a strategy that also reads a larger timeframe. */
const frames = (d: StrategyDef): string => [d.tf, ...d.params.filter((p) => p.kind === 'tf').map((p) => p.def)].map(tfLabel).join(' + ');

const cells = (x: Row): string => {
    const { s, r } = x;
    const cur = exchange().currency;
    const none = (n: number, wide = ''): string => `<td class="num none${wide}">–</td>`.repeat(n);
    if (!s || !s.trades || !r) return none(6) + none(2, ' roomy') + none(1);
    const o = r.summary.outS;
    return `<td class="num">${plainPct(s.winRate, 0)}</td>
        <td class="num">${fixed(s.profitFactor)}</td>
        <td class="num ${tone(s.net)}" title="${esc(fmtMoney(s.net, cur))}">${pct(s.netPct)}</td>
        <td class="num other ${x.o ? tone(x.o.net) : 'none'}">${x.o ? `<a href="${linkTo(x.d.id, !anti)}" title="Open ${esc(titleOf(x.d, !anti))}">${pct(x.o.netPct)}</a>` : '–'}</td>
        <td class="num ${tone(o.net)}">${o.trades ? pct(o.netPct) : '–'}</td>
        <td class="num">${plainPct(s.maxDDPct)}</td>
        <td class="num roomy">${fixed(s.sharpe)}</td>
        <td class="num roomy">${fixed(s.expectancyR)} R</td>
        <td class="num">${s.trades}</td>`;
};

function table(list: Row[]): string {
    if (!list.length) return '<p class="empty">No strategy matches these filters. <button type="button" class="link" data-act="clear">Clear filters</button></p>';
    const head = COLS.map((c) => `<th${c.num ? ` class="num${c.wide ? ' roomy' : ''}"` : ''} aria-sort="${sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c.key}"${c.title ? ` title="${esc(c.title)}"` : ''}>${labelOf(c)}</button></th>`).join('');
    const body = list
        .map(
            (x) => `<tr data-open="${x.d.id}">
        <td class="id">${x.d.id}</td>
        <td class="name"><a href="${linkTo(x.d.id, anti)}">${esc(titleOf(x.d, anti))}</a></td>
        <td>${chip(x.v)}</td>
        <td>${esc(x.d.cat)}</td>
        <td>${frames(x.d)}</td>
        <td>${esc(sessionLabel(x.d.start, x.d.end))}</td>
        ${cells(x)}</tr>`,
        )
        .join('');
    const cards = list
        .map((x) => {
            const { s, r, v, d, o } = x;
            const has = s && s.trades && r;
            return `<a class="card" href="${linkTo(d.id, anti)}">
            <span class="c-top"><b>${esc(titleOf(d, anti))}</b>${chip(v)}</span>
            <span class="c-sub">${d.id}, ${frames(d)}, ${esc(sessionLabel(d.start, d.end))}, ${esc(d.cat)}</span>
            ${
                has
                    ? `<span class="c-nums"><span><i>Net profit</i><b class="${tone(s.net)}">${pct(s.netPct)}</b></span><span><i>Unseen</i><b class="${tone(r.summary.outS.net)}">${r.summary.outS.trades ? pct(r.summary.outS.netPct) : '–'}</b></span><span><i>Win rate</i><b>${plainPct(s.winRate, 0)}</b></span><span><i>Profit factor</i><b>${fixed(s.profitFactor)}</b></span><span><i>Drawdown</i><b>${plainPct(s.maxDDPct, 0)}</b></span></span>${o ? `<span class="c-other">${anti ? 'Original' : 'Anti strategy'}: <b class="${tone(o.net)}">${pct(o.netPct)}</b></span>` : ''}`
                    : `<span class="c-why">${esc(r || run.skipped.has(d.id) ? v.why : d.idea)}</span>`
            }</a>`;
        })
        .join('');
    return `<div class="wide"><table class="grid"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div><div class="cards">${cards}</div>`;
}

const opt = (v: string, label: string, cur: string): string => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;

function filterBar(shown: number): string {
    const active = Object.entries(filters).filter(([k, v]) => k !== 'q' && v).length;
    const sel = (key: keyof typeof filters, label: string, options: string): string => `<label><span>${label}</span><select data-f="${key}">${options}</select></label>`;
    return `<div class="find">
        <label class="search">${icon('search')}<input type="search" data-f="q" value="${esc(filters.q)}" placeholder="Search by name, idea or ID" aria-label="Search strategies" autocomplete="off" spellcheck="false"></label>
        <button type="button" class="btn" data-act="more" aria-expanded="${more}">${icon('filter')} Filters${active ? ` (${active})` : ''}</button>
        <label class="sortby"><span>Sort by</span><select data-act="sort">${COLS.map((c) => `<option value="${c.key}"${sort.key === c.key ? ' selected' : ''}>${c.key === 'other' ? `${labelOf(c)} net profit` : c.label}</option>`).join('')}</select></label>
        <button type="button" class="btn sortdir" data-act="dir" aria-label="Reverse the order">${sort.dir > 0 ? 'Low first' : 'High first'}</button>
    </div>
    <div class="filters"${more ? '' : ' hidden'}>
        ${sel('tf', 'Timeframe', opt('', 'Any', filters.tf) + TIMEFRAMES.map((t) => opt(String(t), tfLabel(t), filters.tf)).join(''))}
        ${sel('cat', 'Category', opt('', 'Any', filters.cat) + CATEGORIES.map((c) => opt(c, c, filters.cat)).join(''))}
        ${sel('ses', 'Trades during', opt('', 'Any time', filters.ses) + BLOCKS.map((b) => opt(b, SESSIONS[b].label, filters.ses)).join(''))}
        ${sel('status', 'Result', opt('', 'Any', filters.status) + opt('profit', 'Profitable', filters.status) + opt('high', 'High performer', filters.status) + opt('under', 'Underperforming', filters.status) + opt('loss', 'Unprofitable (lost money)', filters.status) + opt('none', 'Not backtested', filters.status))}
        ${sel('regime', 'Made money in', opt('', 'Any market', filters.regime) + REGIME_IDS.map((r) => opt(r, REGIMES[r].label, filters.regime)).join(''))}
        ${sel('pf', 'Profit factor', opt('', 'Any', filters.pf) + ['1', '1.2', '1.5', '2'].map((v) => opt(v, `${v} or more`, filters.pf)).join(''))}
        ${sel('dd', 'Drawdown', opt('', 'Any', filters.dd) + ['5', '10', '15', '25'].map((v) => opt(v, `${v}% or less`, filters.dd)).join(''))}
        <button type="button" class="link" data-act="clear"${active || filters.q ? '' : ' hidden'}>Clear filters</button>
    </div>
    <p class="count" aria-live="polite">${countText(shown)}</p>`;
}

function countText(shown: number): string {
    const what = anti ? 'anti strategies' : 'strategies';
    return `${shown === STRATEGIES.length ? `All 100 ${what}` : `${shown} of 100 ${what}`}. Press one to backtest it.`;
}

/** How the signals did when followed and when traded against, over every strategy tested both ways. */
function bothWays(all: Row[]): string {
    const list = all.filter((x) => x.s?.trades && x.o);
    if (list.length < 10) return '';
    const made = (f: (x: Row) => boolean): number => list.filter(f).length;
    const here = made((x) => x.s!.net > 0);
    const there = made((x) => x.o!.net > 0);
    const never = made((x) => x.s!.net <= 0 && x.o!.net <= 0);
    const [original, against] = anti ? [there, here] : [here, there];
    return `<p class="both"><b>Both ways compared.</b> Of ${list.length} strategies, ${original} made money as written and ${against} made money the other way round.${never ? ` The other ${never} lost money both ways: charges and slippage cost more than their signals are worth.` : ''}</p>`;
}

function best(all: Row[]): string {
    const ok = all.filter((x) => x.v.status !== 'none' && x.s);
    if (!ok.length) return '';
    const win = ok.filter((x) => x.v.status !== 'under');
    const top = (list: Row[], f: (s: Row) => number): Row | null => list.reduce<Row | null>((b, x) => (Number.isFinite(f(x)) && (!b || f(x) > f(b)) ? x : b), null);
    const tile = (label: string, x: Row | null, text: string): string => (x ? `<a href="${linkTo(x.d.id, anti)}"><span>${label}</span><b>${text}</b><em>${esc(titleOf(x.d, anti))}</em></a>` : `<div><span>${label}</span><b>–</b><em>No profitable strategy here</em></div>`);
    const a = top(ok, (x) => x.r!.summary.outS.netPct);
    const w = top(ok, (x) => x.s!.winRate);
    const p = top(ok, (x) => x.s!.profitFactor);
    const l = top(win, (x) => -x.s!.maxDDPct);
    return `<div class="bests">
        ${tile('Best on unseen data', a, a ? pct(a.r!.summary.outS.netPct) : '')}
        ${tile('Highest win rate', w, w ? plainPct(w.s!.winRate, 0) : '')}
        ${tile('Highest profit factor', p, p ? fixed(p.s!.profitFactor) : '')}
        ${tile('Lowest drawdown, among profitable', l, l ? plainPct(l.s!.maxDDPct) : '')}
    </div>`;
}

export function dashboard(view: HTMLElement, against: boolean): () => void {
    let list: Row[] = [];
    let all: Row[] = [];
    anti = against;

    const drawTable = (): void => {
        list = visible(all);
        $('#rows').innerHTML = table(list);
        const c = $('.count', view);
        c.textContent = countText(list.length);
        const active = Object.entries(filters).filter(([k, v]) => k !== 'q' && v).length;
        $('[data-act="more"]', view).innerHTML = `${icon('filter')} Filters${active ? ` (${active})` : ''}`;
        $('.filters [data-act="clear"]', view).hidden = !active && !filters.q;
        $('[data-act="dir"]', view).textContent = sort.dir > 0 ? 'Low first' : 'High first';
        const by = $<HTMLSelectElement>('[data-act="sort"]', view);
        by.value = sort.key;
        $('option[value="other"]', by).textContent = `${anti ? 'Original' : 'Anti'} net profit`;
    };

    /** What the switch says about each way: how many were profitable. */
    const figures = (): [Figure, Figure] => {
        const one = (way: boolean): Figure => {
            const list = STRATEGIES.flatMap((d) => resultOf(d.id, way) ?? []);
            if (!list.length) return { text: 'Not tested' };
            const n = list.filter((r) => ['profitable', 'high'].includes(classify(r.summary).status)).length;
            return { text: `${n} profitable`, tone: n ? 'up' : '' };
        };
        return [one(false), one(true)];
    };

    const drawTop = (): void => {
        all = rows();
        const tested = all.filter((x) => x.r);
        const n = (s: Status): number => all.filter((x) => x.v.status === s).length;
        const good = n('profitable') + n('high');
        const lost = all.filter((x) => x.v.status === 'under' && x.s!.net <= 0).length;
        const old = tested.some((x) => x.r!.setup !== setupKey());
        const last = tested.reduce((m, x) => Math.max(m, x.r!.at), 0);
        $('#head').innerHTML = `
            <div class="title">
                <h1>100 ${anti ? 'anti strategies' : 'strategies'}</h1>
                <p>${anti ? 'Every signal traded the other way round: sell where the strategy says buy, and buy where it says sell. ' : ''}${
                    tested.length
                        ? `Tested on ${esc(marketLabel())} (${esc(sourceLabel())}) after all charges. ${history(tested)} Last run ${day(last)}.`
                        : `Not tested ${anti ? 'this way ' : ''}on ${esc(marketLabel())} yet. Run them all to see which ones made money after charges.`
                }</p>
            </div>
            <div class="acts">
                <button type="button" class="btn market" data-act="market"><b>${esc(marketLabel())}</b>${icon('down')}</button>
                ${run.running ? '<button type="button" class="btn" data-act="stop">Stop</button>' : `<button type="button" class="btn primary" data-act="run">${tested.length ? 'Test all again' : 'Test all 100'}</button>`}
            </div>
            ${run.running || run.error ? `<div class="progress${run.error ? ' bad' : ''}" role="status"><div style="width:${Math.max(2, run.progress * 100).toFixed(1)}%"></div><span>${esc(run.error || run.text)}</span></div>` : ''}
            ${isSample() ? '<p class="warnbar">Sample data: these prices are made up. The results show how the page works and say nothing about real performance.</p>' : ''}
            ${waysSwitch(anti, ...figures())}
            ${old && !run.running ? '<p class="warnbar">You changed the charges, capital or history since the last run. Test all again to update these results.</p>' : ''}`;
        const ranked = all
            .filter((x) => x.r && x.r.summary.outS.trades)
            .sort((a, b) => b.r!.summary.outS.netPct - a.r!.summary.outS.netPct)
            .map((x) => ({ id: x.d.id, name: titleOf(x.d, anti), value: x.r!.summary.outS.netPct, kind: x.v.status, note: STATUS[x.v.status].label.toLowerCase() }));
        const over = $('#over');
        over.innerHTML = `
            <dl class="tally">
                <div><dt>Total</dt><dd>100</dd></div>
                <div${good ? ' class="t-up"' : ''}><dt>Profitable</dt><dd>${good}${n('high') ? `<small>${n('high')} high performer${n('high') > 1 ? 's' : ''}</small>` : ''}</dd></div>
                <div${n('under') ? ' class="t-down"' : ''}><dt>Underperforming</dt><dd>${n('under')}${lost ? `<small>${lost} lost money</small>` : ''}</dd></div>
                <div><dt>Not backtested</dt><dd>${n('none')}</dd></div>
            </dl>
            ${bothWays(all)}
            ${
                ranked.length
                    ? `<figure class="ranked"><figcaption>Return on unseen data, best to worst${isSample() ? ' (sample data)' : ''}</figcaption><div id="strip"></div>
                       <ul class="legend"><li><i class="k-high"></i>High performer</li><li><i class="k-up"></i>Profitable</li><li><i class="k-down"></i>Underperforming</li><li><i class="k-none"></i>Too few trades</li></ul></figure>`
                    : ''
            }
            ${best(all)}`;
        const host = document.getElementById('strip');
        if (host) strip(host, ranked, (v) => pct(v, Math.abs(v) < 10 && v % 1 ? 1 : 0), (id) => (location.hash = linkTo(id, anti)));
    };

    view.innerHTML = `<section id="head"></section><section id="over"></section><section id="list">${filterBar(STRATEGIES.length)}<div id="rows"></div></section>
        <details class="rules"><summary>How a strategy is judged</summary>
            <p>The first 70% of the data is in-sample. The last 30% is unseen: it plays no part in choosing settings.</p>
            <ul>
                <li><b>Profitable</b>: made money on unseen data and overall, the average trade wins, and the drawdown stayed under ${LIMITS.maxDD}%.</li>
                <li><b>High performer</b>: also a profit factor of ${LIMITS.high.profitFactor} or more on unseen data, a Sharpe ratio of ${LIMITS.high.sharpe} or more, a drawdown under ${LIMITS.high.maxDD}%, profit in at least ${LIMITS.high.windows} of 5 equal periods, and a result that is unlikely to be luck (t-value of ${LIMITS.high.tStat} or more).</li>
                <li><b>Underperforming</b>: fails any of those tests. Most of these lost money; a few made some but not on unseen data, or with too deep a drawdown.</li>
                <li><b>Not backtested</b>: not run yet, or fewer than ${LIMITS.trades} trades.</li>
            </ul>
            <p><b>Anti strategy</b>: the same signals at the same moments and sizes, with every buy turned into a sell and every sell into a buy. The original’s stop-loss becomes the target, and its target becomes the stop-loss. Charges are paid either way, so signals that carry no information lose money both ways.</p>
            <p>An anti strategy looks good exactly when the original did badly on these same prices, unseen part included. That is not separate proof. Wait for new trades before trusting one.</p>
            <p>When 100 strategies are tested at once, a few will look good by chance. Treat a good result here as a reason to look closer. No strategy is guaranteed to make money.</p></details>`;
    drawTop();
    drawTable();
    carryWay(anti);

    on(view, 'click', '[data-way]', (b) => {
        const next = b.dataset.way === 'anti';
        if (next === anti) return;
        anti = next;
        window.history.replaceState(null, '', listLink(anti));
        carryWay(anti);
        drawTop();
        drawTable();
        $<HTMLButtonElement>('.ways [aria-pressed="true"]', view).focus();
    });
    on(view, 'click', '[data-act]', (b) => {
        const act = b.dataset.act;
        if (act === 'market') {
            void pickMarket().then((ok) => {
                if (ok) {
                    drawTop();
                    drawTable();
                }
            });
        } else if (act === 'run') void runAll();
        else if (act === 'stop') stopAll();
        else if (act === 'more') {
            more = !more;
            $('.filters', view).hidden = !more;
            b.setAttribute('aria-expanded', String(more));
        } else if (act === 'clear') {
            Object.assign(filters, blank);
            $$<HTMLSelectElement | HTMLInputElement>('[data-f]', view).forEach((x) => (x.value = ''));
            drawTable();
        } else if (act === 'dir') {
            sort.dir = sort.dir > 0 ? -1 : 1;
            drawTable();
        }
    });
    on(view, 'click', '[data-sort]', (b) => {
        const key = b.dataset.sort as SortKey;
        const numeric = COLS.find((c) => c.key === key)!.num || key === 'status';
        sort = sort.key === key ? { key, dir: sort.dir > 0 ? -1 : 1 } : { key, dir: numeric && key !== 'maxDDPct' ? -1 : 1 };
        drawTable();
    });
    on(view, 'click', 'tr[data-open]', (tr, e) => {
        // The name is a real link; the rest of the row goes to the same place.
        if (!(e.target as Element).closest('a')) location.hash = linkTo(tr.dataset.open!, anti);
    });
    const set = (e: Event): void => {
        const f = (e.target as HTMLElement).dataset;
        const v = (e.target as HTMLInputElement).value;
        if (f.f) filters[f.f as keyof typeof filters] = v;
        else if (f.act === 'sort') {
            const c = COLS.find((x) => x.key === v)!;
            sort = { key: v as SortKey, dir: (c.num || v === 'status') && v !== 'maxDDPct' ? -1 : 1 };
        } else return;
        drawTable();
    };
    view.addEventListener('input', set);

    const off = onRun(() => {
        drawTop();
        drawTable();
    });
    return () => {
        off();
        view.removeEventListener('input', set);
    };
}
