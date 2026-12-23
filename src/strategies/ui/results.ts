/** Result tables and charts on the backtest page. */
import { STATUS } from '../core/classify';
import type { StrategyConfig } from '../core/config';
import type { MoneySettings } from '../core/run';
import type { Trade } from '../core/engine';
import type { Stats } from '../core/metrics';
import type { WalkResult } from '../core/optimize';
import { REGIMES, REGIME_IDS } from '../core/regime';
import { csvLine, istStamp, tradesCsv } from '../core/csv';
import { clock, tfLong } from '../core/markets';
import type { StrategyDef } from '../core/types';
import type { FullResult } from '../worker';
import { WRITTEN } from '../defs/index';
import { exchange, isSample, marketLabel, sourceLabel } from '../store';
import { chip } from './dashboard';
import { count, day, duration, esc, fixed, fullStamp, money as cash, pct, plainPct, price, signedMoney, stamp, tone } from './dom';
import { histogram, lineChart } from './plots';

const cur = (): string => exchange().currency;

export function headline(r: FullResult): string {
    const a = r.all;
    const cell = (k: string, v: string, cls = '', sub = ''): string => `<div><dt>${k}</dt><dd class="${cls}">${v}</dd>${sub ? `<dd class="sub">${sub}</dd>` : ''}</div>`;
    return `<dl class="heads">
        ${cell('Net profit', pct(a.netPct), tone(a.net), signedMoney(a.net, cur()))}
        ${cell('Unseen data', r.outS.trades ? pct(r.outS.netPct) : '–', tone(r.outS.net), `${r.outS.trades} trades`)}
        ${cell('Win rate', plainPct(a.winRate), '', `${a.wins} won, ${a.losses} lost`)}
        ${cell('Profit factor', fixed(a.profitFactor), '', '1 is break-even')}
        ${cell('Max drawdown', plainPct(a.maxDDPct), '', cash(a.maxDD, cur()))}
        ${cell('Trades', count(a.trades), '', a.trades ? `held ${duration(a.avgHoldMs)}` : '')}
    </dl>`;
}

/** Net result of trades opened after the rules (or a saved version) were written. */
function forward(r: FullResult, since: number, capital: number): { trades: number; pct: number; wins: number } {
    const list = r.trades.filter((t) => t.entryTime >= since);
    return { trades: list.length, pct: (list.reduce((s, t) => s + t.net, 0) / capital) * 100, wins: list.filter((t) => t.net > 0).length };
}

function stages(r: FullResult, c: StrategyConfig, capital: number, walk: WalkResult | null, since: number): string {
    const f = forward(r, Math.max(since, WRITTEN), capital);
    const col = (s: Stats): string[] => [pct(s.netPct), fixed(s.profitFactor), plainPct(s.winRate), plainPct(s.maxDDPct), `${fixed(s.expectancyR)} R`, count(s.trades)];
    const rows = ['Net profit', 'Profit factor', 'Win rate', 'Max drawdown', 'Average trade', 'Trades'];
    const none = rows.map(() => '–');
    const cols: [string, string, string[]][] = [
        ['In-sample', c.fitTo ? 'used by the optimizer' : 'first 70%', col(r.inS)],
        ['Unseen', c.fitTo ? 'after the optimizer’s data' : 'last 30%', r.outS.trades ? col(r.outS) : none],
        ['Walk-forward', walk ? `${walk.folds.length} test periods` : 'not run yet', walk ? [pct(walk.outPct), '–', '–', '–', '–', count(walk.outTrades)] : none],
        ['Forward', `since ${day(Math.max(since, WRITTEN))}`, f.trades ? [pct(f.pct), '–', plainPct((f.wins / f.trades) * 100), '–', '–', count(f.trades)] : ['–', '–', '–', '–', '–', '0']],
    ];
    return `<div class="scroll"><table class="grid stages"><thead><tr><th></th>${cols.map(([t, s]) => `<th class="num">${t}<small>${esc(s)}</small></th>`).join('')}</tr></thead><tbody>
        ${rows.map((n, i) => `<tr><th>${n}</th>${cols.map(([, , v]) => `<td class="num${i === 0 ? ` ${v[i]!.startsWith('+') ? 'up' : v[i]!.startsWith('−') ? 'down' : ''}` : ''}">${v[i]}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div>
        <p class="quiet">Live trading: none. This page never places orders, so there are no live results to show.</p>`;
}

function months(r: FullResult): string {
    const years = [...new Set(r.months.map((m) => m.year))];
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const max = Math.max(3, ...r.months.map((m) => Math.abs(m.pct)));
    const at = new Map(r.months.map((m) => [`${m.year}-${m.month}`, m.pct]));
    return `<div class="scroll"><table class="months"><thead><tr><th></th>${names.map((n) => `<th>${n}</th>`).join('')}<th>Year</th></tr></thead><tbody>${years
        .map((y) => {
            let total = 1;
            const tds = names
                .map((_, m) => {
                    const v = at.get(`${y}-${m}`);
                    if (v == null) return '<td></td>';
                    total *= 1 + v / 100;
                    const a = Math.min(0.55, 0.08 + (Math.abs(v) / max) * 0.47);
                    return `<td style="background:rgba(${v >= 0 ? '38,166,154' : '239,83,80'},${Math.abs(v) < 0.05 ? 0 : a.toFixed(2)})">${pct(v)}</td>`;
                })
                .join('');
            return `<tr><th>${y}</th>${tds}<td class="${tone(total - 1)}"><b>${pct((total - 1) * 100)}</b></td></tr>`;
        })
        .join('')}</tbody></table></div>`;
}

function facts(r: FullResult): string {
    const a = r.all;
    const c = cur();
    const row = (k: string, v: string, cls = ''): string => `<div><dt>${k}</dt><dd class="${cls}">${v}</dd></div>`;
    return `<dl class="facts">
        ${row('Net profit', signedMoney(a.net, c), tone(a.net))}
        ${row('Gross profit', cash(a.grossProfit, c))}
        ${row('Gross loss', cash(-a.grossLoss, c))}
        ${row('Win rate', plainPct(a.winRate))}
        ${row('Profit factor', fixed(a.profitFactor))}
        ${row('Maximum drawdown', `${plainPct(a.maxDDPct)}, ${cash(a.maxDD, c)}`)}
        ${row('Sharpe ratio', fixed(a.sharpe))}
        ${row('Sortino ratio', fixed(a.sortino))}
        ${row('Expectancy per trade', `${signedMoney(a.expectancy, c)}, ${fixed(a.expectancyR)} R`, tone(a.expectancy))}
        ${row('Total trades', `${count(a.trades)} (${a.longs} long, ${a.shorts} short)`)}
        ${row('Average winning trade', cash(a.avgWin, c))}
        ${row('Average losing trade', cash(a.avgLoss, c))}
        ${row('Average holding period', a.trades ? duration(a.avgHoldMs) : '–')}
        ${row('Most wins in a row', String(a.maxWins))}
        ${row('Most losses in a row', String(a.maxLosses))}
        ${row('Long trades made', signedMoney(a.longNet, c), tone(a.longNet))}
        ${row('Short trades made', signedMoney(a.shortNet, c), tone(a.shortNet))}
        ${row('Time in the market', plainPct(a.exposure, 0))}
        ${row('Buying and holding made', pct(a.holdPct), tone(a.holdPct))}
        ${row('Chance check (t-value)', `${fixed(a.tStat, 1)}, ${a.tStat >= 2 ? 'unlikely to be luck' : a.tStat > 0 ? 'could be luck' : 'no edge seen'}`)}
    </dl>`;
}

function chargesTable(r: FullResult): string {
    const p = r.parts;
    const c = cur();
    const total = p.fee + p.tax + p.exchange + p.sebi + p.stamp + p.gst;
    const rows: [string, number][] = [
        ['Brokerage or exchange fee', p.fee],
        ['STT or CTT', p.tax],
        ['Exchange charge', p.exchange],
        ['SEBI fee', p.sebi],
        ['Stamp duty', p.stamp],
        ['GST', p.gst],
    ];
    const before = r.all.net + total + p.slippage;
    return `<dl class="facts">${rows.filter(([, v]) => v > 0).map(([k, v]) => `<div><dt>${k}</dt><dd>${cash(v, c)}</dd></div>`).join('')}
        <div><dt>Slippage and bid-ask gap</dt><dd>${cash(p.slippage, c)}</dd></div>
        <div><dt><b>Total cost</b></dt><dd><b>${cash(total + p.slippage, c)}</b></dd></div>
        <div><dt>Result before costs</dt><dd class="${tone(before)}">${signedMoney(before, c)}</dd></div>
        <div><dt>Result after costs</dt><dd class="${tone(r.all.net)}">${signedMoney(r.all.net, c)}</dd></div></dl>`;
}

function conditions(r: FullResult): string {
    return `<div class="scroll"><table class="grid"><thead><tr><th>Market condition</th><th class="num">Trades</th><th class="num">Net profit</th><th class="num">Win rate</th><th class="num">Profit factor</th><th class="num">Average trade</th></tr></thead><tbody>${REGIME_IDS.map((id) => {
        const s = r.regimes[id];
        if (!s.trades) return `<tr><td>${REGIMES[id].label}</td><td class="num">0</td><td class="num none">–</td><td class="num none">–</td><td class="num none">–</td><td class="num none">–</td></tr>`;
        return `<tr><td>${REGIMES[id].label}</td><td class="num">${s.trades}</td><td class="num ${tone(s.net)}">${signedMoney(s.net, cur())}</td><td class="num">${plainPct(s.winRate, 0)}</td><td class="num">${fixed(s.profitFactor)}</td><td class="num">${fixed(s.expectancyR)} R</td></tr>`;
    }).join('')}</tbody></table></div><p class="quiet">Read from the last closed hourly candle when each trade was signalled. Volatility and volume can overlap with trend, so a trade may be counted in more than one row.</p>`;
}

export function resultsPane(host: HTMLElement, r: FullResult, c: StrategyConfig, m: MoneySettings, walk: WalkResult | null, since: number): void {
    if (!r.all.trades) {
        host.innerHTML = `<p class="empty">No trades in this period. ${r.tooSmall ? `The account was too small for the smallest order on ${r.tooSmall} signals: raise the capital or the position size.` : 'Try a longer period, a wider session, or looser settings.'}</p>`;
        return;
    }
    const notes: string[] = [];
    if (r.ruined) notes.push('The account ran out of money during this test, so trading stopped there.');
    if (r.unclear) notes.push(`${r.unclear} trade${r.unclear > 1 ? 's' : ''} had the stop and target inside the same candle. ${m.intrabar === 'worst' ? 'They were counted as stopped out.' : 'The order was guessed from the candle’s shape.'}`);
    if (r.tooSmall) notes.push(`${r.tooSmall} signals were skipped because the account was too small for the smallest order.`);
    if (r.open) notes.push('One trade was still open at the end. It is not counted.');
    host.innerHTML = `
        <p class="verdict">${chip(r.verdict)} ${esc(r.verdict.why)}.${isSample() ? ' <b>These are made-up prices, so this is not a real result.</b>' : ''}</p>
        <h3>Did it hold up?</h3>${stages(r, c, m.capital, walk, since)}
        <h3>Capital over time</h3><div id="eq"></div>
        <h3>Drawdown</h3><div id="dd"></div>
        <h3>All numbers</h3>${facts(r)}
        <h3>Five equal periods</h3>
        <div class="scroll"><table class="grid"><thead><tr><th>Period</th><th class="num">Net profit</th><th class="num">Trades</th><th class="num">Win rate</th><th class="num">Profit factor</th><th class="num">Drawdown</th></tr></thead><tbody>${r.windows.map((w) => `<tr><td>${day(w.from)} to ${day(w.to)}</td><td class="num ${tone(w.net)}">${pct(w.netPct)}</td><td class="num">${w.trades}</td><td class="num">${plainPct(w.winRate, 0)}</td><td class="num">${fixed(w.profitFactor)}</td><td class="num">${plainPct(w.maxDDPct)}</td></tr>`).join('')}</tbody></table></div>
        <h3>Return by month</h3>${months(r)}
        <h3>How trades ended</h3><p class="quiet">Each trade as a multiple of the money risked (R). −1 R is a full stop-loss.</p><div id="hist"></div>
        <h3>What charges cost</h3>${chargesTable(r)}
        <h3>By market condition</h3>${conditions(r)}
        ${notes.length ? `<ul class="notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}`;
    const start = m.capital;
    const compact = (v: number): string => cash(v, cur(), 0);
    lineChart(host.querySelector('#eq')!, [{ name: 'Capital', color: '#4c8dff', t: r.curve.t, v: r.curve.v }], { height: 220, format: compact, time: day, base: start, split: { t: r.splitTime, label: 'Unseen data' }, label: 'Capital over time' });
    let peak = start;
    const dd = r.curve.v.map((v) => {
        peak = Math.max(peak, v);
        return peak > 0 ? ((v - peak) / peak) * 100 : 0;
    });
    lineChart(host.querySelector('#dd')!, [{ name: 'Drawdown', color: '#ef5350', t: r.curve.t, v: dd }], { height: 130, format: (v) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0)}%`, time: day, fillTo: 0, label: 'Fall from the highest capital so far' });
    histogram(host.querySelector('#hist')!, r.trades.map((t) => t.r));
}

/** Trade times, with the year when the test covers most of one. */
const clockText = (r: FullResult): ((ms: number) => string) => (r.all.to - r.all.from > 330 * 86_400_000 ? fullStamp : stamp);

const PAGE = 100;
export function tradesPane(host: HTMLElement, r: FullResult, tick: number, selected: number, page: number): void {
    const n = r.trades.length;
    if (!n) {
        host.innerHTML = '<p class="empty">No trades to list.</p>';
        return;
    }
    const pages = Math.ceil(n / PAGE);
    const from = n - (page + 1) * PAGE;
    const when = clockText(r);
    const rows: string[] = [];
    for (let i = n - 1 - page * PAGE; i >= Math.max(0, from); i--) {
        const t = r.trades[i]!;
        rows.push(`<tr data-trade="${i}"${i === selected ? ' class="on"' : ''}><td class="num">${i + 1}</td><td>${t.side > 0 ? 'Long' : 'Short'}</td><td>${when(t.entryTime)}</td><td class="num">${price(t.entry, tick)}</td><td>${when(t.exitTime)}</td><td class="num">${price(t.exit, tick)}</td><td class="num">${price(t.stop, tick)}</td><td class="num">${price(t.target, tick)}</td><td class="num ${tone(t.net)}">${signedMoney(t.net, cur())}</td><td class="num ${tone(t.r)}">${fixed(t.r)} R</td><td>${t.reason}</td></tr>`);
    }
    host.innerHTML = `<div class="bar"><p class="quiet">Newest first. Press a trade to see it on the chart.</p><button type="button" class="btn" data-act="trades-csv">Download trades (CSV)</button></div>
        <div class="scroll"><table class="grid trades"><thead><tr><th class="num">No</th><th>Side</th><th>Entry (IST)</th><th class="num">Price</th><th>Exit (IST)</th><th class="num">Price</th><th class="num">Stop</th><th class="num">Target</th><th class="num">Net</th><th class="num">Result</th><th>Ended by</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
        ${pages > 1 ? `<div class="pager"><button type="button" class="btn" data-page="${page - 1}"${page ? '' : ' disabled'}>Newer</button><span>${page + 1} of ${pages}</span><button type="button" class="btn" data-page="${page + 1}"${page < pages - 1 ? '' : ' disabled'}>Older</button></div>` : ''}`;
}

export function tradeLine(r: FullResult, i: number): string {
    const t: Trade = r.trades[i]!;
    // The exit rarely needs its year: only when the trade ran into the next one.
    const over = new Date(t.exitTime).getUTCFullYear() !== new Date(t.entryTime).getUTCFullYear();
    return `<b>Trade ${i + 1} of ${r.trades.length}</b> <span>${t.side > 0 ? 'Long' : 'Short'}, ${clockText(r)(t.entryTime)} to ${(over ? clockText(r) : stamp)(t.exitTime)}</span> <span class="${tone(t.net)}">${fixed(t.r)} R</span> <span>${t.reason}</span>`;
}

/** One file: what was tested, every number, then every trade. */
export function resultsCsv(d: StrategyDef, c: StrategyConfig, m: MoneySettings, r: FullResult, version: string): string {
    const L: (string | number)[][] = [];
    if (isSample()) L.push(['WARNING', 'Sample data: made-up prices. Not a real result.']);
    L.push(['Strategy', `${d.id} ${d.name}`], ['Version', version], ['Market', `${marketLabel()} (${sourceLabel()})`], ['Timeframe', tfLong(c.tf)], ['Session (IST)', `${clock(c.start)} to ${clock(c.end)}`], ['Test period (IST)', `${istStamp(r.all.from)} to ${istStamp(r.all.to)}`], ['Starting capital', m.capital], ['Verdict', STATUS[r.verdict.status].label], []);
    L.push(['Settings', '']);
    for (const p of d.params) L.push([p.label, p.kind === 'clock' ? clock(c.params[p.key]!) : c.params[p.key]!]);
    L.push(['ATR period', c.atrLen], ['Stop multiplier', c.stopX], ['Target multiplier', c.targetX], ['Trailing stop multiplier', c.trailX], []);
    L.push(['Result', 'Whole test', 'In-sample', 'Unseen data']);
    const line = (k: string, f: (s: Stats) => number): void => void L.push([k, f(r.all), f(r.inS), f(r.outS)]);
    line('Net profit', (s) => s.net);
    line('Net profit %', (s) => s.netPct);
    line('Gross profit', (s) => s.grossProfit);
    line('Gross loss', (s) => -s.grossLoss);
    line('Win rate %', (s) => s.winRate);
    line('Profit factor', (s) => s.profitFactor);
    line('Maximum drawdown %', (s) => s.maxDDPct);
    line('Sharpe ratio', (s) => s.sharpe);
    line('Sortino ratio', (s) => s.sortino);
    line('Expectancy', (s) => s.expectancy);
    line('Expectancy (R)', (s) => s.expectancyR);
    line('Total trades', (s) => s.trades);
    line('Average winning trade', (s) => s.avgWin);
    line('Average losing trade', (s) => s.avgLoss);
    line('Average holding, minutes', (s) => s.avgHoldMs / 60_000);
    line('Most wins in a row', (s) => s.maxWins);
    line('Most losses in a row', (s) => s.maxLosses);
    line('Charges paid', (s) => s.costs);
    L.push([], ['Trades', '']);
    return `${L.map(csvLine).join('\n')}\n${tradesCsv(r.trades)}\n`;
}
