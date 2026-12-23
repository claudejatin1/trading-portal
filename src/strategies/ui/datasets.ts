/** Price data and saved versions kept in this browser, and ways to add more. */
import { MIN, fromRows, istDow, istMinute, type Bars, type Quality } from '../core/bars';
import { classify } from '../core/classify';
import { csvLine, istStamp, jsonToCsv, parseCsv, type ParsedCsv } from '../core/csv';
import { EXCHANGES, clock, hoursOn, tfLabel, type ExchangeId } from '../core/markets';
import { inferTick } from '../core/run';
import { sampleRows } from '../core/sample';
import { persistent, type StoredSeries } from '../data/db';
import { addSeries, byId, dropSeries, dropVersion, refreshSeries, select, seriesQuality, state } from '../store';
import { chip } from './dashboard';
import { $, count, day, dialog, download, duration, esc, fullStamp, on, pct, plainPct, toast, tone } from './dom';

const LINK = 'trading-portal.strategies.link';
const MAX_MB = 80;

interface Pending {
    file: string;
    parsed: ParsedCsv;
    name: string;
    ex: ExchangeId;
    zone: 'ist' | 'utc';
    mark: 'start' | 'end';
    tick: number;
    lot: number;
    point: number;
}

/** The parsed file with its clock choices applied. */
function barsOf(p: Pending): Bars {
    const shift = (p.zone === 'utc' && p.parsed.noZone ? 330 * MIN : 0) - (p.mark === 'end' ? p.parsed.tf * MIN : 0);
    return fromRows(shift ? p.parsed.rows.map((r) => ({ ...r, time: r.time + shift })) : p.parsed.rows, p.parsed.tf);
}

/** Share of candles that open inside the exchange's hours, 0 to 1. */
function inHours(b: Bars, ex: ExchangeId): number {
    const e = EXCHANGES[ex];
    if (e.always) return 1;
    let ok = 0;
    for (let i = 0; i < b.n; i++) {
        const h = hoursOn(e, b.time[i]!)!;
        const t = istMinute(b.time[i]!);
        if (t >= h.open && t < h.close) ok++;
    }
    return ok / Math.max(1, b.n);
}

/** Many Indian data files stamp a candle with the time it ended. The day's first stamp gives that away. */
function endStamped(b: Bars, ex: ExchangeId): boolean {
    const e = EXCHANGES[ex];
    if (e.always || b.tf >= 1440) return false;
    let start = 0;
    let end = 0;
    let last = -1;
    for (let i = 0; i < b.n; i++) {
        const d = Math.floor((b.time[i]! + 330 * MIN) / 86_400_000);
        if (d === last) continue;
        last = d;
        const t = istMinute(b.time[i]!);
        const open = hoursOn(e, b.time[i]!)!.open;
        if (t === open) start++;
        else if (t === open + b.tf || t === open + b.tf - 1) end++;
    }
    return end > start;
}

const guessExchange = (name: string, p: ParsedCsv): ExchangeId => {
    const n = name.toUpperCase();
    if (/BTC|ETH|SOL|XRP|USDT?\b|CRYPTO/.test(n) && !/USDINR/.test(n)) return 'delta';
    if (/USDINR|EURINR|GBPINR|JPYINR/.test(n)) return 'nse_cur';
    if (/GOLD|SILVER|CRUDE|COPPER|ZINC|NATURALGAS|MCX/.test(n)) return 'mcx';
    if (/FUT|NIFTY|SENSEX/.test(n)) return 'nse_fut';
    // Trades at the weekend: a market that never closes.
    const weekend = p.rows.slice(0, 20_000).filter((r) => [0, 6].includes(new Date(r.time + 330 * MIN).getUTCDay())).length;
    return weekend > Math.min(20_000, p.rows.length) * 0.15 ? 'delta' : 'nse_eq';
};

const qualityText = (q: Quality, b: Bars): string => {
    const bits = [`${plainPct(q.completePct, q.completePct > 99.95 || q.completePct < 10 ? 0 : 1)} complete`];
    if (q.gaps) bits.push(`${count(q.gaps)} gap${q.gaps > 1 ? 's' : ''}, the longest ${duration(q.longestGap * b.tf * MIN)}`);
    if (q.emptyDays) bits.push(`${q.emptyDays} weekday${q.emptyDays > 1 ? 's' : ''} without data (holidays or missing)`);
    return bits.join('. ');
};

const SOURCE: Record<StoredSeries['source'], string> = { delta: 'Delta Exchange India', csv: 'Your file', sample: 'Made-up prices' };

export function dataPage(view: HTMLElement): () => void {
    let gone = false;
    let pending: Pending | null = null;

    view.innerHTML = `<section id="head"><div class="title"><h1>Data</h1><p>Price history used for the tests. Everything here stays in this browser.</p></div></section>
        <div class="data-grid">
            <section><h2>Add a price file</h2>
                <p>A CSV with these columns: Timestamp, Open, High, Low, Close, Volume. Use 1-minute candles if you can: every other timeframe is built from them.</p>
                <label class="drop" id="drop"><input type="file" id="file" accept=".csv,.txt,.tsv,.json,text/csv"><b>Choose a file</b><span>or drop it here</span></label>
                <button type="button" class="link" data-act="example">Download an example of the format</button>
                <div id="pending"></div>
            </section>
            <section><h2>NSE, MCX and other live data</h2>
                <p>Crypto comes straight from Delta Exchange India. The Indian exchanges have no free live feed, so for those you can upload a file, or connect your own data server.</p>
                <details class="rules"><summary>Connect your own data server</summary>
                    <p>You need two things:</p>
                    <ul><li>A paid data plan with a broker, such as Zerodha’s Kite Connect or Upstox.</li><li>A small server of your own that holds the broker’s secret key and passes candles on to this page. The key must never be put in a web page.</li></ul>
                    <p>The server should answer with CSV, or with a JSON list of candles as Kite Connect and Upstox return it, and allow requests from this site (CORS).</p>
                    <form id="link" class="fs"><label class="f wide-f"><span>Address</span><input name="url" type="url" required placeholder="https://example.com/candles?symbol={symbol}&interval={minutes}&from={from}&to={to}"><small>{symbol}, {minutes}, {from} and {to} are filled in for you. Dates look like 2026-12-23.</small></label>
                        <label class="f"><span>Symbol</span><input name="symbol" type="text" required placeholder="NIFTY-FUT"></label>
                        <label class="f"><span>Candle length, minutes</span><input name="minutes" type="number" min="1" max="240" value="5" required></label>
                        <label class="f"><span>Days back</span><input name="days" type="number" min="1" max="3650" value="365" required></label>
                        <button type="submit" class="btn primary">Get candles</button></form>
                </details>
            </section>
        </div>
        <section><h2>Saved price data</h2><div id="series"><p class="quiet">Reading</p></div></section>
        <section><h2>Your saved versions</h2><div id="versions"></div></section>
        <section><h2>Hours and charges used</h2><div class="scroll"><table class="grid stack"><thead><tr><th>Exchange</th><th>Trading hours</th><th>Charges at the start</th></tr></thead><tbody>${Object.values(EXCHANGES)
            .map((e) => {
                const c = e.charges;
                const bits = [`${c.feePct}%${c.feeCap ? ` or ${e.currency}${c.feeCap}` : ''} per order`];
                if (c.taxSellPct) bits.push(`${e.id === 'mcx' ? 'CTT' : 'STT'} ${c.taxSellPct}% on sells`);
                if (c.exchangePct) bits.push(`exchange ${c.exchangePct}%`);
                if (c.stampBuyPct) bits.push(`stamp ${c.stampBuyPct}% on buys`);
                bits.push(`GST ${c.gstPct}%`, `slippage ${c.slippagePct}%`);
                return `<tr><td><b>${esc(e.name)}</b></td><td class="wrap">${esc(e.hoursText)}</td><td class="wrap">${bits.join(', ')}</td></tr>`;
            })
            .join('')}</tbody></table></div><p class="quiet">Checked on 23 December 2026. You can change every charge on a strategy’s page. A session outside an exchange’s hours is never traded.</p></section>`;

    // ── adding a file ──

    async function take(text: string, file: string, name: string): Promise<void> {
        const box = $('#pending', view);
        try {
            const parsed = parseCsv(text.trimStart().startsWith('{') || text.trimStart().startsWith('[') ? jsonToCsv(text) : text);
            if (parsed.tf >= 1440) throw new Error('This file has daily candles. The strategies here trade on 1-minute to 4-hour candles, so choose intraday data.');
            if (parsed.tf < 1) throw new Error('Candles shorter than one minute can’t be used.');
            const ex = guessExchange(name, parsed);
            pending = { file, parsed, name: name.toUpperCase(), ex, zone: 'ist', mark: 'start', tick: 0, lot: EXCHANGES[ex].qtyStep, point: 1 };
            pending.tick = inferTick(barsOf(pending));
            if (parsed.noZone && inHours(barsOf(pending), ex) < 0.6 && inHours(barsOf({ ...pending, zone: 'utc' }), ex) > 0.9) pending.zone = 'utc';
            if (endStamped(barsOf(pending), ex)) pending.mark = 'end';
            drawPending();
            box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        } catch (e) {
            pending = null;
            box.innerHTML = `<p class="warnbar bad">${esc(e instanceof Error ? e.message : String(e))}</p>`;
        }
    }

    function drawPending(): void {
        const p = pending!;
        const b = barsOf(p);
        const e = EXCHANGES[p.ex];
        const q = seriesQuality({ bars: b, ex: p.ex } as StoredSeries);
        const inside = inHours(b, p.ex);
        const warn = [...p.parsed.notes];
        if (inside < 0.9) warn.push(`Only ${Math.round(inside * 100)}% of these candles fall inside ${e.short} hours (${clock(hoursOn(e, Date.now())!.open)} to ${clock(hoursOn(e, Date.now())!.close)} IST). Check the exchange and the time zone. Candles outside the hours are never traded.`);
        if (b.time[b.n - 1]! > Date.now() + 86_400_000) warn.push('Some times are in the future. Check the date format.');
        const sel = (k: string, v: string, list: [string, string][]): string => `<select data-p="${k}">${list.map(([x, t]) => `<option value="${x}"${x === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
        $('#pending', view).innerHTML = `<form class="pend" autocomplete="off"><h3>${esc(p.file)}</h3>
            <p>${count(b.n)} candles of ${b.tf} minute${b.tf > 1 ? 's' : ''}, ${fullStamp(b.time[0]!)} to ${fullStamp(b.time[b.n - 1]!)} IST. ${qualityText(q, b)}.</p>
            ${warn.length ? `<ul class="notes">${warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
            <div class="fs">
                <label class="f"><span>Name</span><input type="text" data-p="name" maxlength="40" value="${esc(p.name)}"></label>
                <label class="f"><span>Exchange</span>${sel('ex', p.ex, Object.values(EXCHANGES).map((x): [string, string] => [x.id, x.id === 'delta' ? 'Crypto, open 24 hours' : x.name]))}<small>${esc(e.hoursText)}</small></label>
                ${p.parsed.noZone ? `<label class="f"><span>Times in the file are</span>${sel('zone', p.zone, [['ist', 'India time'], ['utc', 'UTC']])}</label>` : ''}
                <label class="f"><span>Each time is when the candle</span>${sel('mark', p.mark, [['start', 'Starts'], ['end', 'Ends']])}</label>
                <label class="f"><span>Smallest price step</span><input type="number" inputmode="decimal" step="any" min="0" data-p="tick" value="${p.tick}"></label>
                <label class="f"><span>Smallest quantity (lot size)</span><input type="number" inputmode="decimal" step="any" min="0" data-p="lot" value="${p.lot}"></label>
                <label class="f"><span>Money per 1 point for quantity 1</span><input type="number" inputmode="decimal" step="any" min="0" data-p="point" value="${p.point}"><small>1 for shares and index futures</small></label>
            </div>
            <div class="bar"><button type="submit" class="btn primary">Save and use</button><button type="button" class="btn" data-act="cancel">Cancel</button></div></form>`;
    }

    view.addEventListener('change', (e) => {
        const t = e.target as HTMLInputElement;
        if (t.id === 'file') {
            const f = t.files?.[0];
            if (f) void readFile(f);
            t.value = '';
            return;
        }
        const k = t.dataset.p;
        if (!k || !pending) return;
        if (k === 'name') pending.name = t.value.trim() || pending.name;
        else if (k === 'ex') {
            pending.ex = t.value as ExchangeId;
            pending.lot = EXCHANGES[pending.ex].qtyStep;
            pending.mark = endStamped(barsOf({ ...pending, mark: 'start' }), pending.ex) ? 'end' : 'start';
        } else if (k === 'zone') pending.zone = t.value as Pending['zone'];
        else if (k === 'mark') pending.mark = t.value as Pending['mark'];
        else if (Number(t.value) > 0) pending[k as 'tick' | 'lot' | 'point'] = Number(t.value);
        else toast('That value has to be above zero', true);
        drawPending();
    });

    async function readFile(f: File): Promise<void> {
        if (f.size > MAX_MB * 1e6) return void ($('#pending', view).innerHTML = `<p class="warnbar bad">That file is ${Math.round(f.size / 1e6)} MB. The limit is ${MAX_MB} MB: split it, or use larger candles.</p>`);
        $('#pending', view).innerHTML = '<p class="quiet">Reading the file</p>';
        await take(await f.text(), f.name, f.name.replace(/\.[^.]+$/, '').replace(/[_\s]+/g, ' ').slice(0, 40));
    }

    view.addEventListener('submit', (e) => {
        e.preventDefault();
        const form = e.target as HTMLFormElement;
        if (form.id === 'link') return void getLink(form);
        if (form.classList.contains('pend')) void savePending();
    });

    async function savePending(): Promise<void> {
        const p = pending;
        if (!p) return;
        const b = barsOf(p);
        const key = `csv:${p.name}:${b.tf}:${Date.now().toString(36)}`;
        const kept = await addSeries({ key, source: 'csv', symbol: p.name, name: p.file, ex: p.ex, bars: b, tick: p.tick, qtyStep: p.lot, pointValue: p.point, addedAt: Date.now(), notes: p.parsed.notes });
        pending = null;
        await select({ kind: 'csv', symbol: key });
        toast(kept ? `“${p.name}” saved and in use` : 'In use, but this browser could not save it. It lasts until you close the page.', !kept);
        location.hash = '#/';
    }

    async function getLink(form: HTMLFormElement): Promise<void> {
        const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
        try {
            localStorage.setItem(LINK, JSON.stringify(v));
        } catch {
            /* not remembered in a private window */
        }
        const iso = (ms: number): string => new Date(ms + 330 * MIN).toISOString().slice(0, 10);
        const fill: Record<string, string> = { symbol: v.symbol!, minutes: v.minutes!, from: iso(Date.now() - Number(v.days) * 86_400_000), to: iso(Date.now()) };
        const url = v.url!.replace(/\{(\w+)\}/g, (all, k: string) => (k in fill ? encodeURIComponent(fill[k]!) : all));
        const btn = $<HTMLButtonElement>('button[type="submit"]', form);
        btn.disabled = true;
        btn.textContent = 'Getting candles';
        try {
            const r = await fetch(url);
            if (!r.ok) throw new Error(`Your server answered with error ${r.status}.`);
            const text = await r.text();
            if (!gone) await take(text, `${v.symbol} from ${new URL(url).host}`, v.symbol!);
        } catch (e) {
            const m = e instanceof Error ? e.message : String(e);
            if (!gone) toast(/fetch|network|load failed/i.test(m) ? 'Your server could not be reached. Check the address, and that it allows requests from this site (CORS).' : m, true);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Get candles';
        }
    }
    try {
        const saved = JSON.parse(localStorage.getItem(LINK) ?? '{}') as Record<string, string>;
        for (const [k, v] of Object.entries(saved)) {
            const i = view.querySelector<HTMLInputElement>(`#link [name="${CSS.escape(k)}"]`);
            if (i) i.value = v;
        }
    } catch {
        /* nothing saved */
    }

    const drop = $('#drop', view);
    drop.addEventListener('dragover', (e) => {
        e.preventDefault();
        drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('over');
        const f = e.dataTransfer?.files[0];
        if (f) void readFile(f);
    });

    // ── lists ──

    function drawSeries(): void {
        const using = state.sel.kind === 'csv' ? state.sel.symbol : `delta:${state.sel.symbol}`;
        $('#series', view).innerHTML = !state.series.length
            ? '<p class="quiet">Nothing saved yet. Delta candles are kept here after a test, so the next one starts faster.</p>'
            : `<div class="scroll"><table class="grid stack"><thead><tr><th>Market</th><th>Source</th><th>History</th><th>How complete</th><th></th></tr></thead><tbody>${state.series
                  .map((s) => {
                      const q = seriesQuality(s);
                      const on = s.source === 'csv' ? s.key === using : `delta:${s.symbol}` === using;
                      return `<tr><td><b>${esc(s.symbol)}</b> ${tfLabel(s.bars.tf)}${on ? ' <span class="chip now">In use</span>' : ''}</td><td>${SOURCE[s.source]}${s.source === 'csv' ? `, ${esc(EXCHANGES[s.ex].short)}` : ''}</td><td>${count(s.bars.n)} candles, ${day(q.first)} to ${day(q.last)}</td><td class="wrap">${qualityText(q, s.bars)}${s.notes?.length ? `. ${esc(s.notes.join('. '))}` : ''}</td>
                      <td class="row-acts">${s.source === 'csv' && !on ? `<button type="button" class="btn" data-use="${esc(s.key)}">Use</button>` : ''}<button type="button" class="btn" data-export="${esc(s.key)}">Export</button><button type="button" class="btn" data-drop="${esc(s.key)}">Delete</button></td></tr>`;
                  })
                  .join('')}</tbody></table></div>${persistent ? '' : '<p class="warnbar">This browser is not letting the page save data, so it will be gone when you close the page. Private windows often do this.</p>'}`;
    }

    function drawVersions(): void {
        $('#versions', view).innerHTML = !state.versions.length
            ? '<p class="quiet">None yet. Change a strategy’s settings and press “Save configuration”: the original stays as it is.</p>'
            : `<div class="scroll"><table class="grid stack"><thead><tr><th>Version</th><th>Strategy</th><th>Result when saved</th><th></th></tr></thead><tbody>${[...state.versions]
                  .reverse()
                  .map((v) => {
                      const s = v.summary;
                      return `<tr><td class="name"><a href="#/${v.id}/${v.key}">${esc(v.name)}</a>${v.note ? `<small>${esc(v.note)}</small>` : ''}</td><td>${v.id} ${esc(byId.get(v.id)!.name)}, ${tfLabel(v.config.tf)} on ${esc(v.marketLabel)}, ${day(v.createdAt)}</td><td>${
                          s && s.all.trades ? `<b class="${tone(s.all.net)}">${pct(s.all.netPct)}</b>, unseen ${s.outS.trades ? `<b class="${tone(s.outS.net)}">${pct(s.outS.netPct)}</b>` : '–'} ${chip(classify(s))}` : 'Not run with these settings'
                      }</td><td class="row-acts"><button type="button" class="btn" data-dropv="${v.key}">Delete</button></td></tr>`;
                  })
                  .join('')}</tbody></table></div>`;
    }

    on(view, 'click', '[data-act]', (b) => {
        if (b.dataset.act === 'cancel') {
            pending = null;
            $('#pending', view).innerHTML = '';
        } else if (b.dataset.act === 'example') {
            const nse = EXCHANGES.nse_eq;
            const rows = sampleRows({ tf: 5, bars: 14 * 288, end: Date.UTC(2026, 11, 22, 9, 55), start: 2_500, seed: 5, tick: 0.05 }).filter((r) => {
                const h = hoursOn(nse, r.time)!;
                const t = istMinute(r.time);
                return t >= h.open && t < h.close && istDow(r.time) % 6 !== 0;
            });
            download('example_format_made_up_prices.csv', `Timestamp,Open,High,Low,Close,Volume\n${rows.map((r) => csvLine([istStamp(r.time), r.open, r.high, r.low, r.close, r.volume ?? 0])).join('\n')}\n`, 'text/csv');
        }
    });
    on(view, 'click', '[data-use]', (b) => {
        void select({ kind: 'csv', symbol: b.dataset.use! }).then(() => {
            drawSeries();
            toast(`Testing on “${state.series.find((s) => s.key === b.dataset.use)?.symbol}” now`);
        });
    });
    on(view, 'click', '[data-export]', (b) => {
        const s = state.series.find((x) => x.key === b.dataset.export)!;
        const x = s.bars;
        const lines = ['Timestamp,Open,High,Low,Close,Volume'];
        for (let i = 0; i < x.n; i++) lines.push(`${istStamp(x.time[i]!)},${x.open[i]},${x.high[i]},${x.low[i]},${x.close[i]},${x.volume[i]}`);
        download(`${s.symbol.replace(/[^\w]+/g, '_')}_${tfLabel(x.tf)}.csv`, lines.join('\n') + '\n', 'text/csv');
    });
    on(view, 'click', '[data-drop]', (b) => {
        const s = state.series.find((x) => x.key === b.dataset.drop)!;
        void confirm(`Delete ${s.symbol} ${tfLabel(s.bars.tf)} candles?`, s.source === 'csv' ? 'The file is removed from this browser. Results already saved for it stay.' : 'They will be downloaded again the next time they are needed.', 'Delete candles').then(async (yes) => {
            if (!yes) return;
            await dropSeries(s.key);
            drawSeries();
            toast('Candles deleted');
        });
    });
    on(view, 'click', '[data-dropv]', (b) => {
        const v = state.versions.find((x) => x.key === b.dataset.dropv)!;
        void confirm('Delete this version?', `“${esc(v.name)}” will be removed from this browser. The original strategy is not affected.`, 'Delete version').then(async (yes) => {
            if (!yes) return;
            await dropVersion(v.key);
            drawVersions();
            toast('Version deleted');
        });
    });

    drawVersions();
    void refreshSeries().then(() => {
        if (!gone) drawSeries();
    });
    return () => {
        gone = true;
    };
}

const confirm = async (title: string, html: string, yes: string): Promise<boolean> =>
    (await dialog(title, `<p>${html}</p><footer><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn bad" id="cf-ok">${yes}</button></footer>`, (d, close) => $('#cf-ok', d).addEventListener('click', () => close('yes')))) === 'yes';
