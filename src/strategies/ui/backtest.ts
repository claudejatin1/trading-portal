/** The backtest page for one strategy: settings, chart, results, optimizer, comparison and Pine export. */
import type { StrategyConfig } from '../core/config';
import { opposite, sameConfig } from '../core/config';
import { STATUS } from '../core/classify';
import { entryRules, exitRules, hasTarget, indicators, num, paramText, riskLabels, rrText, sidesOf, stopText, targetText, titleOf } from '../core/describe';
import { clock, sessionLabel, tfEach, tfLabel, tfLong } from '../core/markets';
import type { Stats } from '../core/metrics';
import { apply, axisValues, defaultAxes, type Axis, type AxisRange, type OptimizeResult, type WalkResult } from '../core/optimize';
import { toPine } from '../core/pine';
import { REGIMES } from '../core/regime';
import type { MoneySettings } from '../core/run';
import type { Market as Kind } from '../core/types';
import { send, type Job } from '../engineClient';
import { STOPPED, STRATEGIES, byId, dataEpoch, dropVersion, ensure, exchange, isSample, marketLabel, money, originalConfig, pairSymbol, saveResults, saveVersion, select, setMoney, setupKey, sourceLabel, state, type Version } from '../store';
import type { StoredSeries } from '../data/db';
import type { FullResult, Summary } from '../worker';
import { $, $$, copy, count, day, dialog, download, esc, fixed, icon, on, pct, plainPct, toast, tone } from './dom';
import { TradeChart } from './chart';
import { chip } from './dashboard';
import { pickMarket } from './picker';
import { SERIES, lineChart } from './plots';
import { headline, resultsCsv, resultsPane, tradeLine, tradesPane } from './results';
import { carryWay, linkTo, listLink, waysSwitch, type Figure } from './ways';
import { applySetting, settingsForm, type Range } from './settings';
import { tradesCsv } from '../core/csv';

const TABS = [
    ['results', 'Results'],
    ['trades', 'Trades'],
    ['rules', 'Rules'],
    ['optimize', 'Optimize'],
    ['walk', 'Walk-forward'],
    ['compare', 'Compare'],
    ['pine', 'Pine Script'],
] as const;
type Tab = (typeof TABS)[number][0];

const KINDS: Record<Kind, string> = { crypto: 'Crypto perpetuals', index: 'Index futures', stocks: 'Large, liquid shares', commodity: 'Commodity futures', currency: 'Currency futures' };

const slug = (s: string): string => s.replace(/[^\w]+/g, '_').replace(/^_|_$/g, '');

export function backtestPage(root: HTMLElement, id: string, versionKey: string | null): () => void {
    const d = byId.get(id)!;
    const version: Version | null = state.versions.find((v) => v.key === versionKey && v.id === id) ?? null;
    let cfg = version ? structuredClone(version.config) : originalConfig(id, versionKey === 'anti');
    /** The settings to go back to: the saved version, or the written ones for the way being traded now. */
    const start = (): StrategyConfig => (version ? structuredClone(version.config) : originalConfig(id, !!cfg.anti));
    /** What becomes of the stop and target when the signals are traded the other way round. */
    let mode: 'swap' | 'same' = cfg.anti ?? 'swap';
    const range: Range = {};
    let res: FullResult | null = null;
    /** What the result on screen was made with, which may differ from the form. */
    let made: { cfg: StrategyConfig; money: MoneySettings } = { cfg, money: money() };
    let series: StoredSeries | null = null;
    let tab: Tab = 'results';
    let dirty = false;
    let busy = false;
    let error = '';
    let selected = -1;
    let page = 0;
    let gone = false;
    /** Counts runs, so a slow one can't overwrite a newer one. */
    let runNo = 0;
    const openGroups = new Set(window.matchMedia('(min-width: 900px)').matches ? ['strategy', 'session', 'risk'] : ['strategy', 'risk']);
    let settingsOpen = window.matchMedia('(min-width: 900px)').matches;

    let axes: AxisRange[] = defaultAxes(d, cfg);
    let maxRuns = 300;
    let folds = 5;
    let opt: OptimizeResult | null = null;
    let walk: WalkResult | null = null;
    let job: { kind: 'optimize' | 'walk'; job: Job<unknown>; at: number; of: number } | null = null;
    /** Empty until something is chosen: then it is the other way of trading the same strategy. */
    let versus = '';
    let other: { label: string; r: FullResult } | null = null;

    const versions = (): Version[] => state.versions.filter((v) => v.id === id);
    /** The settings are the written ones, for whichever way is being traded. */
    const isWritten = (c = cfg): boolean => sameConfig(c, originalConfig(id, !!c.anti));

    root.innerHTML = `
        <header class="bt-top">
            <a class="btn back" href="${listLink(!!cfg.anti)}">${icon('back')} Back to strategies</a>
            <div class="bt-name"><h1 id="bt-title">${esc(titleOf(d, !!cfg.anti))}</h1><p>${d.id}, ${esc(d.cat)}, ${tfLabel(d.tf)} recommended <span id="bt-chip"></span></p></div>
            <label class="ver"><span>Version</span><select id="bt-ver"><option value="">Default settings</option>${versions().map((v) => `<option value="${v.key}"${v.key === version?.key ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>
        </header>
        <div id="bt-ways"></div>
        <p class="warnbar" id="bt-open" hidden>No stop-loss. The original has no fixed target, so its exact opposite has nothing to limit a loss. <button type="button" class="link" data-act="guard">Use the original’s stop distance instead</button></p>
        <p class="warnbar" id="bt-sample" hidden>Sample data: these prices are made up. The results show how the page works and say nothing about real performance.</p>
        <div class="bt-acts" role="toolbar" aria-label="Backtest controls">
            <button type="button" class="btn primary" data-act="run">Run backtest</button>
            <button type="button" class="btn" data-act="optimize">Optimize strategy</button>
            <button type="button" class="btn" data-act="reset">Reset parameters</button>
            <button type="button" class="btn" data-act="save">Save configuration</button>
            <button type="button" class="btn" data-act="export">Export results</button>
        </div>
        <div id="bt-note" class="progress" role="status" hidden></div>
        <div class="bt-grid">
            <aside class="bt-set"><button type="button" class="set-toggle" data-act="toggle" aria-expanded="${settingsOpen}"><b>Settings</b><span id="set-sum"></span>${icon('down')}</button><form id="bt-form" autocomplete="off"></form></aside>
            <div class="bt-main">
                <div id="bt-head"></div>
                <section class="bt-chart">
                    <div class="ch-bar">
                        <ul class="legend" id="ch-legend"></ul>
                        <div class="ch-tog"><label><input type="checkbox" data-tog="trades" checked> Trades</label><label><input type="checkbox" data-tog="lines" checked> Indicators</label><label><input type="checkbox" data-tog="bands"> ATR bands</label></div>
                    </div>
                    <div id="ch-host"></div>
                    <div class="ch-trade" id="ch-trade" hidden></div>
                </section>
                <nav class="tabs" role="tablist">${TABS.map(([k, t]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}">${t}</button>`).join('')}</nav>
                <div id="bt-pane" role="tabpanel"></div>
            </div>
        </div>`;

    const chart = new TradeChart($('#ch-host', root));
    const pane = $('#bt-pane', root);

    // ── drawing ──

    const inputs = (): string => JSON.stringify([cfg, range, money(), state.sel, d.pair ? pairSymbol() : '']);

    const summary = (): string => {
        const swap = cfg.anti === 'swap';
        const level = `${num(cfg.stopX)}${d.stop.type === 'atr' ? ' ATR' : ' ATR past level'}`;
        return `${tfLabel(cfg.tf)}, ${sessionLabel(cfg.start, cfg.end)}, ${swap ? 'target' : 'stop'} ${level}, ${hasTarget(d, cfg) ? `reward ${rrText(d, cfg)}` : swap ? 'no stop-loss' : 'no fixed target'}`;
    };

    /** The switch between the strategy and its anti strategy, with what each made on the last run. */
    function drawWays(): void {
        const anti = !!cfg.anti;
        const figure = (s: Stats): Figure => (s.trades ? { text: pct(s.netPct), tone: tone(s.net) } : { text: 'No trades' });
        const none: Figure = { text: '' };
        const [ran, turned] = res ? [figure(res.all), figure(res.other.all)] : [none, none];
        // Both figures come from the last run, whichever way that one was traded.
        $('#bt-ways', root).innerHTML = made.cfg.anti ? waysSwitch(anti, turned, ran) : waysSwitch(anti, ran, turned);
        $('#bt-ways', root).classList.toggle('stale', !!res && (dirty || busy));
        $('#bt-open', root).hidden = !(cfg.anti === 'swap' && !hasTarget(d, cfg));
        $('#bt-title', root).textContent = titleOf(d, anti);
        $<HTMLAnchorElement>('.back', root).href = listLink(anti);
        document.title = `${id} ${titleOf(d, anti)} · Trading Portal`;
        carryWay(anti);
    }

    function drawForm(): void {
        const form = $('#bt-form', root);
        const span = series ? { from: series.bars.time[0]!, to: series.bars.time[series.bars.n - 1]! } : null;
        form.innerHTML = settingsForm(d, cfg, range, span, openGroups);
        form.hidden = !settingsOpen;
        $('#set-sum', root).textContent = summary();
    }

    function note(text: string, share = -1, bad = false): void {
        const n = $('#bt-note', root);
        n.hidden = !text;
        n.className = `progress${bad ? ' bad' : ''}`;
        n.innerHTML = `<div style="width:${share >= 0 ? Math.max(2, share * 100).toFixed(1) : 0}%"></div><span>${text}</span>`;
    }

    function drawHead(): void {
        drawWays();
        $('#bt-chip', root).innerHTML = res && isWritten() && !version ? chip(res.verdict) : '';
        $('#bt-head', root).innerHTML = res ? `<p class="tested">${esc(marketLabel())} (${esc(sourceLabel())}), ${tfEach(res.bars.tf)} candles, ${day(res.all.from)} to ${day(res.all.to)}${isWritten() ? '' : ', <b>changed settings</b>'}</p>${headline(res)}` : '';
        $('#bt-head', root).classList.toggle('stale', dirty || busy);
        const run = $<HTMLButtonElement>('[data-act="run"]', root);
        run.disabled = busy;
        run.textContent = busy ? 'Running' : 'Run backtest';
        run.classList.toggle('attn', dirty);
    }

    function drawLegend(): void {
        $('#ch-legend', root).innerHTML = res
            ? [...res.lines.map((l, i) => `<li><i style="background:${SERIES[i % SERIES.length]}"></i>${esc(l.title)}</li>`), '<li><i class="tri buy"></i>Buy</li>', '<li><i class="tri sell"></i>Sell</li>', '<li><i class="dot"></i>Exit</li>'].join('')
            : '';
    }

    function drawTrade(): void {
        const box = $('#ch-trade', root);
        const n = res?.trades.length ?? 0;
        box.hidden = !n;
        if (!n || !res) return;
        const t = res.trades[selected];
        box.innerHTML = `<button type="button" class="icon" data-step="-1" aria-label="Earlier trade"${selected > 0 || selected < 0 ? '' : ' disabled'}>${icon('back')}</button>
            <p>${t ? tradeLine(res, selected) : `${count(n)} trades. Press a marker or use the arrows to look at them one by one.`}</p>
            <button type="button" class="icon" data-step="1" aria-label="Later trade"${selected >= 0 && selected < n - 1 ? '' : ' disabled'}>${icon('next')}</button>`;
    }

    function showTrade(i: number): void {
        if (!res) return;
        selected = Math.max(0, Math.min(res.trades.length - 1, i));
        drawTrade();
        void chart.focus(selected);
        if (tab === 'trades') {
            page = Math.floor((res.trades.length - 1 - selected) / 100);
            drawPane();
        }
    }

    function drawPane(): void {
        for (const b of $$('[data-tab]', root)) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
        pane.classList.toggle('stale', (dirty || busy) && (tab === 'results' || tab === 'trades'));
        if (tab === 'rules') return void (pane.innerHTML = rulesPane());
        if (tab === 'pine') return void (pane.innerHTML = pinePane());
        if (tab === 'optimize' || tab === 'walk') return drawSearch();
        if (error && !res) {
            pane.innerHTML = `<div class="empty"><p>${esc(error)}</p><p><button type="button" class="btn" data-act="run">Try again</button> <button type="button" class="btn" data-act="market">Choose another market</button> <button type="button" class="btn" data-act="sample">Try it on sample data</button></p></div>`;
            return;
        }
        if (!res) return void (pane.innerHTML = '<p class="empty">Results will appear here.</p>');
        if (tab === 'results') resultsPane(pane, d, res, made.cfg, made.money, walk, version?.createdAt ?? 0);
        else if (tab === 'trades') tradesPane(pane, res, series?.tick ?? 0.01, selected, page);
        else comparePane();
    }

    // ── running ──

    async function run(): Promise<void> {
        const mine = ++runNo;
        const old = (): boolean => gone || mine !== runNo;
        busy = true;
        error = '';
        note('Getting candles');
        drawHead();
        drawPane();
        try {
            const started = dataEpoch();
            const setup = setupKey();
            const before = inputs();
            const used = structuredClone(cfg);
            const cash = money();
            const span = { ...range };
            const data = await ensure(used.tf, !!d.pair, (text, p) => {
                if (!old()) note(esc(p.total ? `${text}, ${Math.round((p.done / p.total) * 100)}%` : text), p.total ? p.done / p.total : 0);
            });
            if (old()) return;
            series = data;
            note('Testing');
            // The exchange's own fee arrives with the market list, so it is read again after loading.
            const paid = { ...cash, charges: money().charges };
            const r = await send<FullResult>({ type: 'run', config: used, other: opposite(used, mode), money: paid, from: span.from, to: span.to }).promise;
            if (old()) return;
            res = r;
            made = { cfg: used, money: paid };
            dirty = inputs() !== before;
            selected = -1;
            page = 0;
            other = null;
            if (isWritten(used) && !span.from && !span.to) {
                const [own, turned] = [summaryOf(r), isWritten(opposite(used, mode)) ? summaryOf(r.other) : undefined];
                await saveResults(id, used.anti ? { anti: own, original: turned } : { original: own, anti: turned }, started, setup);
            }
            if (old()) return;
            drawForm();
            drawLegend();
            drawTrade();
            void chart.load(r, { symbol: marketLabel(), marks: d.marks ?? [], bandX: used.bandX }).catch((e: unknown) => console.warn('[strategies] chart', e));
        } catch (e) {
            if (old()) return;
            const m = e instanceof Error ? e.message : String(e);
            error = m === STOPPED ? 'The download was stopped. Run the backtest again to finish it.' : m;
        } finally {
            if (!old()) {
                busy = false;
                if (error) note(esc(error), -1, true);
                else if (dirty) askToRun();
                else note('');
                drawHead();
                drawPane();
            }
        }
    }

    const summaryOf = (r: Summary): Summary => ({ all: r.all, inS: r.inS, outS: r.outS, windows: r.windows, regimes: r.regimes, verdict: r.verdict, tooSmall: r.tooSmall });

    /** Settings and results no longer match: say so, with the button right there. */
    function askToRun(): void {
        note('Settings changed since this result.');
        const n = $('#bt-note', root);
        n.classList.add('ask');
        n.insertAdjacentHTML('beforeend', '<button type="button" class="btn primary" data-act="run">Run backtest</button>');
    }

    /** Another market: same strategy and settings, new candles. */
    function marketChanged(): void {
        range.from = range.to = undefined;
        res = null;
        series = null;
        other = null;
        opt = null;
        walk = null;
        job?.job.cancel();
        $('#bt-sample', root).hidden = !isSample();
        drawForm();
        drawLegend();
        drawTrade();
        void run();
    }

    function changed(c: StrategyConfig, redraw: boolean): void {
        const refit = c.tf !== cfg.tf || c.anti !== cfg.anti;
        cfg = c;
        if (c.anti) mode = c.anti;
        dirty = true;
        opt = null;
        walk = null;
        if (refit) axes = defaultAxes(d, cfg);
        if (redraw) drawForm();
        else $('#set-sum', root).textContent = summary();
        if (!busy) askToRun();
        drawHead();
        drawPane();
    }

    /** Trade the same signals the other way round, with the settings that are on screen now. */
    function turnRound(): void {
        cfg = opposite(cfg, mode);
        axes = defaultAxes(d, cfg);
        opt = walk = null;
        versus = '';
        // The address follows, so a reload or a shared link opens the same way. A saved version keeps its own.
        if (!version) history.replaceState(null, '', linkTo(id, !!cfg.anti));
        drawForm();
        void run();
        $<HTMLButtonElement>('.ways [aria-pressed="true"]', root).focus();
    }

    function useConfig(c: StrategyConfig): void {
        cfg = c;
        axes = defaultAxes(d, cfg);
        tab = 'results';
        drawForm();
        void run();
    }

    async function save(): Promise<void> {
        const n = versions().length + 1;
        const first = `${cfg.anti ? 'Anti version' : 'Version'} ${n}`;
        const name = await dialog(
            'Save as a new version',
            `<p>The original strategy stays as it is. This saves your current settings next to it.</p><label class="f"><span>Name</span><input id="v-name" type="text" maxlength="60" value="${first}"></label><label class="f"><span>Note (optional)</span><input id="v-note" type="text" maxlength="200" value="${esc(cfg.fitTo ? 'Found by the optimizer' : '')}"></label><footer><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="v-ok">Save version</button></footer>`,
            (dlg, close) => {
                const input = $<HTMLInputElement>('#v-name', dlg);
                const ok = (): void => close(JSON.stringify([input.value.trim() || first, $<HTMLInputElement>('#v-note', dlg).value.trim()]));
                $('#v-ok', dlg).addEventListener('click', ok);
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        ok();
                    }
                });
                setTimeout(() => input.select());
            },
        );
        if (!name) return;
        const [title, text] = JSON.parse(name) as [string, string];
        const fresh = res && !dirty ? summaryOf(res) : null;
        const v = await saveVersion(id, title, cfg, text, fresh);
        toast(`Saved “${title}”`);
        location.hash = `#/${id}/${v.key}`;
    }

    // ── rules ──

    function rulesPane(): string {
        const sides = sidesOf(d, cfg);
        const anti = cfg.anti;
        const list = (s: 'long' | 'short'): string => `<div><h4>${s === 'long' ? 'Buy when' : 'Sell when'}${anti ? ` <small>the original ${s === 'long' ? 'sells' : 'buys'} here</small>` : ''}</h4><ol>${entryRules(d, cfg, s).map((r) => `<li>${esc(r)}</li>`).join('')}</ol></div>`;
        const exits = exitRules(d, cfg, sides[0]!);
        const ex2 = sides[1] ? exitRules(d, cfg, sides[1]) : null;
        const json = {
            strategy_id: d.id,
            name: titleOf(d, !!anti),
            signals: anti ? 'traded_the_other_way_round' : 'as_written',
            ...(anti ? { stop_and_target: anti === 'swap' ? 'swapped' : 'original_distances' } : {}),
            timeframe: tfLabel(cfg.tf),
            session_start: clock(cfg.start),
            session_end: clock(cfg.end),
            indicators: { ...Object.fromEntries(d.params.map((p) => [p.key, p.kind === 'clock' ? clock(cfg.params[p.key]!) : p.kind === 'tf' ? tfLabel(cfg.params[p.key]!) : cfg.params[p.key]!])), atr_period: cfg.atrLen },
            risk: { stop_loss_type: d.stop.type.toUpperCase(), stop_multiplier: cfg.stopX, target_type: d.target.type.toUpperCase(), target_multiplier: cfg.targetX, trailing_stop_atr: cfg.trailX, max_candles: cfg.limit, on_opposite_signal: cfg.opp, position_sizing: cfg.sizing.mode === 'risk' ? 'risk_based' : cfg.sizing.mode, position_value: cfg.sizing.value, max_leverage: cfg.sizing.maxLev },
        };
        const idea = anti
            ? `<h3>The idea</h3><p><b>Trade against this strategy: sell when it says buy, and buy when it says sell.</b></p><p>This pays only if the original’s signals are wrong often enough to cover the charges, which are paid either way. ${anti === 'swap' ? `It is the exact opposite trade at the same moment and size. The original’s stop-loss is the target, ${hasTarget(d, cfg) ? 'and its target is the stop-loss.' : 'and there is no stop-loss because the original has no fixed target.'}` : 'Only buy and sell are turned round. The stop-loss and target stay as far from the entry price as the original’s.'}</p><h3>The original idea</h3>`
            : '<h3>The idea</h3>';
        return `<div class="prose">
            ${idea}<p><b>${esc(d.idea)}</b></p><p>${esc(d.about)}</p>
            <dl class="facts"><div><dt>${anti ? 'The original suits' : 'Suits'}</dt><dd>${d.good.map((g) => REGIMES[g].label.toLowerCase()).join(', ')}</dd></div><div><dt>Instruments</dt><dd>${d.on.map((k) => KINDS[k]).join(', ')}</dd></div><div><dt>Recommended timeframe</dt><dd>${tfLong(d.tf)}</dd></div><div><dt>Session</dt><dd>${esc(sessionLabel(d.start, d.end))}, ${clock(d.start)} to ${clock(d.end)} IST</dd></div><div><dt>Risk to reward</dt><dd>${rrText(d, cfg)}</dd></div></dl>
            <h3>Entry rules</h3><p class="quiet">All must be true when a candle closes. The order fills at the next candle’s open.</p><div class="two">${sides.map(list).join('')}</div>
            <h3>Exit rules</h3><dl class="exits">${exits.map((e, i) => `<div><dt>${e.label}</dt><dd>${esc(e.text)}${ex2 && ex2[i]!.text !== e.text ? `<br><span class="quiet">For sells:</span> ${esc(ex2[i]!.text)}` : ''}</dd></div>`).join('')}</dl>
            <h3>Indicators</h3><div class="scroll"><table class="grid"><thead><tr><th>Indicator</th><th>Settings</th><th>What it does here</th></tr></thead><tbody>${indicators(d, cfg).map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.settings || '–')}</td><td class="wrap">${esc(x.purpose)}</td></tr>`).join('')}</tbody></table></div>
            <details class="rules"><summary>Configuration as JSON</summary><pre>${esc(JSON.stringify(json, null, 2))}</pre></details>
        </div>`;
    }

    // ── optimizer and walk-forward ──

    const chosen = (): Axis[] => axes.filter((a) => a.on).map((a) => ({ key: a.key, label: a.label, values: axisValues(a) }));
    const show = (key: string, v: number): string => (key.startsWith('p.') ? paramText(d, key.slice(2), v) : v === 0 && /^(f\.|trailX)/.test(key) ? 'off' : num(v));

    function drawSearch(): void {
        const isOpt = tab === 'optimize';
        const combos = chosen().reduce((n, a) => n * Math.max(1, a.values.length), 1);
        const running = job?.kind === tab;
        pane.innerHTML = `<div class="prose">
            <p>${isOpt ? 'Tries many settings and picks the ones that hold up, not the ones with the most profit. The data is split in time order: <b>50% training</b>, <b>25% validation</b> and <b>25% test</b>. The test part is opened once, for the winner only.' : 'Chooses settings on one stretch of data, trades them on the next unseen stretch, then moves forward and repeats. This shows what regular re-tuning would really have earned.'}</p>
            <div class="scroll"><table class="grid axes"><thead><tr><th>Vary</th><th>From</th><th>To</th><th>Step</th><th class="num">Values</th></tr></thead><tbody>${axes
                .map(
                    (a, i) => `<tr><td><label class="chk"><input type="checkbox" data-ax="${i}" data-p="on"${a.on ? ' checked' : ''}> ${esc(a.label)}</label></td>${
                        a.choices
                            ? `<td colspan="3" class="quiet">${a.choices.map((v) => esc(show(a.key, v))).join(', ')}</td>`
                            : (['min', 'max', 'step'] as const).map((p) => `<td><input type="number" inputmode="decimal" step="any" min="0" data-ax="${i}" data-p="${p}" value="${a[p]}" aria-label="${esc(a.label)} ${p}"></td>`).join('')
                    }<td class="num">${a.on ? axisValues(a).length : '–'}</td></tr>`,
                )
                .join('')}</tbody></table></div>
            <div class="bar">
                <label class="row-field"><span>Try up to</span><select data-act="max">${[100, 300, 1000].map((n) => `<option${n === maxRuns ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
                ${isOpt ? '' : `<label class="row-field"><span>Test periods</span><select data-act="folds">${[3, 4, 5, 6, 8].map((n) => `<option${n === folds ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`}
                ${running ? '<button type="button" class="btn" data-act="halt">Stop</button>' : `<button type="button" class="btn primary" data-act="search"${combos < 2 ? ' disabled' : ''}>${isOpt ? 'Start optimizing' : 'Start walk-forward test'}</button>`}
                <span class="quiet">${combos < 2 ? 'Tick at least one setting to vary.' : combos > maxRuns ? `${count(combos)} combinations. An even random sample of ${maxRuns} will be tried.` : `${count(combos)} combinations.`}</span>
            </div>
            ${running ? `<div class="progress"><div style="width:${((job!.at / Math.max(1, job!.of)) * 100).toFixed(1)}%"></div><span>Tried ${job!.at} of ${job!.of || '…'}</span></div>` : ''}
            <div id="found">${isOpt ? optResult() : walkResult()}</div></div>`;
        if (!isOpt && walk) {
            lineChart($('#wf-eq', pane), [{ name: 'Re-tuned', color: '#4c8dff', t: walk.curve.t, v: walk.curve.v }], { height: 200, format: (v) => v.toFixed(0), time: day, base: 100, label: 'Walk-forward capital, starting at 100' });
        }
    }

    const statCells = (s: Stats | null): string => (s && s.trades ? `<td class="num ${tone(s.net)}">${pct(s.netPct)}</td><td class="num">${fixed(s.profitFactor)}</td><td class="num">${plainPct(s.winRate, 0)}</td><td class="num">${plainPct(s.maxDDPct)}</td><td class="num">${s.trades}</td>` : '<td class="num none">–</td>'.repeat(5));
    const statHead = '<th class="num">Net profit</th><th class="num">Profit factor</th><th class="num">Win rate</th><th class="num">Drawdown</th><th class="num">Trades</th>';

    function optResult(): string {
        if (!opt) return '';
        const { best, bestTest, base, baseTest } = opt;
        if (!best || !bestTest) return '<p class="empty">No combination made enough trades to judge (15 in training and 8 in validation). Try a longer history or a lower timeframe.</p>';
        const better = bestTest.netPct > baseTest.netPct;
        const same = best.values.every((v, i) => v === base.values[i]);
        const text = same
            ? `Your starting settings came out best of the ${opt.tried} tried. There is nothing to change.`
            : best.steady <= 0
              ? `None of the ${opt.tried} combinations made money steadily in both training and validation. The least bad one ${bestTest.net > 0 ? 'made' : 'lost'} ${plainPct(Math.abs(bestTest.netPct))} on the unseen test data, against ${pct(baseTest.netPct)} for your starting settings.`
              : bestTest.net > 0
                ? `The best settings also made money on the unseen test data: ${pct(bestTest.netPct)}, against ${pct(baseTest.netPct)} for your starting settings.${better ? '' : ' Your starting settings did better there, so there is no reason to change.'}`
                : `The best settings lost ${plainPct(Math.abs(bestTest.netPct))} on the unseen test data. The search found a pattern in the past that did not continue, so these settings are not worth using.`;
        const block = (name: string, a: Stats, b: Stats, c: Stats): string => `<tbody><tr class="sub"><th colspan="6">${name}</th></tr><tr><td>Training</td>${statCells(a)}</tr><tr><td>Validation</td>${statCells(b)}</tr><tr><td><b>Test (unseen)</b></td>${statCells(c)}</tr></tbody>`;
        return `<h3>Result</h3><p class="verdict">${esc(text)}</p>
            <dl class="facts">${opt.axes.map((a, i) => `<div><dt>${esc(a.label)}</dt><dd>${esc(show(a.key, best.values[i]!))}${best.values[i] !== base.values[i] ? ` <span class="quiet">(was ${esc(show(a.key, base.values[i]!))})</span>` : ''}</dd></div>`).join('')}</dl>
            <div class="scroll"><table class="grid"><thead><tr><th></th>${statHead}</tr></thead>${block('Best settings found', best.train, best.valid, bestTest)}${block('Your starting settings', base.train, base.valid, baseTest)}</table></div>
            <div class="bar"><button type="button" class="btn${better && bestTest.net > 0 && best.steady > 0 ? ' primary' : ''}" data-act="use"${same ? ' disabled' : ''}>Use these settings</button><span class="quiet">Tried ${opt.tried} of ${count(opt.total)}. Test data: ${day(opt.cut2)} to ${day(opt.to)}.</span></div>
            <h3>The steadiest settings</h3><p class="quiet">Ranked by the weaker of the training and validation scores, averaged with neighbouring settings. The score weighs the average trade against its spread, the number of trades and the drawdown.</p>
            <div class="scroll"><table class="grid"><thead><tr>${opt.axes.map((a) => `<th>${esc(a.label)}</th>`).join('')}<th class="num">Training</th><th class="num">Validation</th><th class="num">Profit factor</th><th class="num">Drawdown</th><th class="num">Trades</th><th class="num">Score</th></tr></thead><tbody>${opt.top
                .slice(0, 15)
                .map((c) => `<tr>${c.values.map((v, i) => `<td>${esc(show(opt!.axes[i]!.key, v))}</td>`).join('')}<td class="num ${tone(c.train.net)}">${pct(c.train.netPct)}</td><td class="num ${tone(c.valid.net)}">${pct(c.valid.netPct)}</td><td class="num">${fixed(c.valid.profitFactor)}</td><td class="num">${plainPct(Math.max(c.train.maxDDPct, c.valid.maxDDPct))}</td><td class="num">${c.train.trades + c.valid.trades}</td><td class="num">${fixed(c.steady)}</td></tr>`)
                .join('')}</tbody></table></div>`;
    }

    function walkResult(): string {
        if (!walk) return '';
        const kept = walk.outPct > 0 && Number.isFinite(walk.efficiency) ? ` It kept about ${Math.max(0, Math.round(walk.efficiency * 100))}% of its training speed.` : '';
        const text = walk.outPct > 0 ? `Re-tuning on a schedule made ${pct(walk.outPct)} on data it had not seen.${kept}` : `Re-tuning on a schedule lost ${plainPct(Math.abs(walk.outPct))} on data it had not seen.`;
        return `<h3>Result</h3><p class="verdict">${esc(text)} Leaving the settings alone made ${pct(walk.fixedPct)} over the same periods.</p><div id="wf-eq"></div>
            <div class="scroll"><table class="grid"><thead><tr><th>Tested on</th>${walk.axes.map((a) => `<th>${esc(a.label)}</th>`).join('')}<th class="num">Training</th><th class="num">Test</th><th class="num">Trades</th><th class="num">Settings left alone</th></tr></thead><tbody>${walk.folds
                .map((f) => `<tr><td>${day(f.trainTo)} to ${day(f.testTo)}</td>${f.values ? f.values.map((v, i) => `<td>${esc(show(walk!.axes[i]!.key, v))}</td>`).join('') : `<td colspan="${walk!.axes.length}" class="quiet">Too few trades to choose</td>`}<td class="num ${tone(f.train?.net ?? 0)}">${f.train ? pct(f.train.netPct) : '–'}</td><td class="num ${tone(f.test?.net ?? 0)}"><b>${f.test ? pct(f.test.netPct) : '–'}</b></td><td class="num">${f.test?.trades ?? 0}</td><td class="num ${tone(f.fixed.net)}">${pct(f.fixed.netPct)}</td></tr>`)
                .join('')}</tbody></table></div>`;
    }

    async function search(kind: 'optimize' | 'walk'): Promise<void> {
        if (job || busy) return;
        const ax = chosen();
        try {
            await ensure(cfg.tf, !!d.pair, (t) => note(esc(t)));
            if (gone) return;
            if (dirty) askToRun();
            else note('');
            const base = { config: structuredClone(cfg), money: money(), axes: ax, max: maxRuns, from: range.from, to: range.to };
            const tick = (at: number, of: number): void => {
                if (!job || gone) return;
                job.at = at;
                job.of = of;
                const bar = pane.querySelector<HTMLElement>('.progress');
                if (bar && tab === kind) bar.innerHTML = `<div style="width:${((at / of) * 100).toFixed(1)}%"></div><span>Tried ${at} of ${of}</span>`;
            };
            const j = kind === 'optimize' ? send<OptimizeResult>({ type: 'optimize', ...base }, tick) : send<WalkResult>({ type: 'walk', ...base, folds }, tick);
            job = { kind, job: j as Job<unknown>, at: 0, of: 0 };
            drawPane();
            const r = await j.promise;
            if (gone) return;
            if (kind === 'optimize') opt = r as OptimizeResult;
            else walk = r as WalkResult;
        } catch (e) {
            const m = e instanceof Error ? e.message : String(e);
            if (m !== 'Stopped' && !gone) toast(m, true);
        } finally {
            job = null;
            if (!gone) drawPane();
        }
    }

    // ── compare ──

    function comparePane(): void {
        const mine = versions().filter((v) => v.key !== version?.key || dirty);
        if (!versus) versus = cfg.anti ? 'original' : 'anti';
        pane.innerHTML = `<div class="prose"><div class="bar"><label class="row-field"><span>Compare with</span><select data-act="versus">
            <option value="original"${versus === 'original' ? ' selected' : ''}>Original strategy</option>
            <option value="anti"${versus === 'anti' ? ' selected' : ''}>Anti strategy</option>
            ${mine.length ? `<optgroup label="Saved versions">${mine.map((v) => `<option value="${v.key}"${versus === v.key ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</optgroup>` : ''}
            <optgroup label="Other strategies">${STRATEGIES.filter((s) => s.id !== id && (!s.pair || state.sel.kind !== 'csv')).map((s) => `<option value="${s.id}"${versus === s.id ? ' selected' : ''}>${s.id} ${esc(s.name)}</option>`).join('')}</optgroup></select></label>
            ${version ? '<button type="button" class="btn" data-act="drop">Delete this version</button>' : ''}</div><div id="cmp"><p class="quiet">Testing</p></div></div>`;
        void compareRun();
    }

    async function compareRun(): Promise<void> {
        const box = pane.querySelector<HTMLElement>('#cmp');
        // While a test is running this pane is drawn again when it finishes.
        if (!box || !res || busy) return;
        if (dirty) {
            box.innerHTML = '<p class="empty">Run the backtest with your new settings to compare them. <button type="button" class="btn" data-act="run">Run backtest</button></p>';
            return;
        }
        const saved = versus.startsWith('v_') ? state.versions.find((v) => v.key === versus)! : null;
        const own = versus === 'original' || versus === 'anti';
        const c = saved ? structuredClone(saved.config) : own ? originalConfig(id, versus === 'anti') : originalConfig(versus);
        const name = saved ? saved.name : versus === 'original' ? 'Original' : versus === 'anti' ? 'Anti strategy' : byId.get(versus)!.name;
        if (own && sameConfig(c, cfg)) {
            box.innerHTML = `<p class="empty">These are the ${versus === 'anti' ? 'anti strategy’s' : 'original'} settings already. Change a setting and run the backtest, or pick something else to compare with.</p>`;
            return;
        }
        try {
            if (!other || other.label !== versus) {
                await ensure(c.tf, !!byId.get(c.id)!.pair, (t) => (box.innerHTML = `<p class="quiet">${esc(t)}</p>`));
                const r = await send<FullResult>({ type: 'run', config: c, other: opposite(c), money: made.money, from: range.from, to: range.to }).promise;
                if (gone || !box.isConnected) return;
                other = { label: versus, r };
            }
            const a = res;
            const b = other.r;
            const rows: [string, (r: FullResult) => string, (r: FullResult) => number][] = [
                ['Net profit', (r) => pct(r.all.netPct), (r) => r.all.netPct],
                ['Unseen data', (r) => (r.outS.trades ? pct(r.outS.netPct) : '–'), (r) => r.outS.netPct],
                ['Profit factor', (r) => fixed(r.all.profitFactor), (r) => r.all.profitFactor],
                ['Win rate', (r) => plainPct(r.all.winRate), (r) => r.all.winRate],
                ['Max drawdown', (r) => plainPct(r.all.maxDDPct), (r) => -r.all.maxDDPct],
                ['Sharpe ratio', (r) => fixed(r.all.sharpe), (r) => r.all.sharpe],
                ['Sortino ratio', (r) => fixed(r.all.sortino), (r) => r.all.sortino],
                ['Average trade', (r) => `${fixed(r.all.expectancyR)} R`, (r) => r.all.expectancyR],
                ['Trades', (r) => count(r.all.trades), () => NaN],
                ['Status', (r) => STATUS[r.verdict.status].label, () => NaN],
            ];
            const me = version && sameConfig(cfg, version.config) ? version.name : !isWritten() ? 'Your settings' : cfg.anti ? 'Anti strategy' : own ? 'Original' : d.name;
            box.innerHTML = `<div class="scroll"><table class="grid"><thead><tr><th></th><th class="num">${esc(me)}</th><th class="num">${esc(name)}</th></tr></thead><tbody>${rows
                .map(([k, f, v]) => {
                    const x = v(a);
                    const y = v(b);
                    const tie = f(a) === f(b);
                    return `<tr><th>${k}</th><td class="num${!tie && x > y ? ' win' : ''}">${f(a)}</td><td class="num${!tie && y > x ? ' win' : ''}">${f(b)}</td></tr>`;
                })
                .join('')}</tbody></table></div><p class="quiet">The better number in each row is in bold. Both ran on the same market, period and charges.</p>
                <h3>Capital, starting at 100</h3><ul class="legend"><li><i style="background:${SERIES[1]}"></i>${esc(me)}</li><li><i style="background:${SERIES[0]}"></i>${esc(name)}</li></ul><div id="cmp-eq"></div>${versus.startsWith('STR') ? '' : diffTable(c, name)}`;
            const cap = made.money.capital;
            lineChart($('#cmp-eq', box), [
                { name: me, color: SERIES[1]!, t: a.curve.t, v: a.curve.v.map((v) => (v / cap) * 100) },
                { name, color: SERIES[0]!, t: b.curve.t, v: b.curve.v.map((v) => (v / cap) * 100) },
            ], { height: 230, format: (v) => v.toFixed(0), time: day, base: 100, label: 'Capital of both versions' });
        } catch (e) {
            if (!gone) box.innerHTML = `<p class="empty">${esc(e instanceof Error ? e.message : String(e))}</p>`;
        }
    }

    function diffTable(c: StrategyConfig, name: string): string {
        const rows: [string, string, string][] = [];
        const add = (k: string, x: string, y: string): void => void (x !== y && rows.push([k, x, y]));
        const way = (x: StrategyConfig): string => (!x.anti ? 'Followed' : x.anti === 'swap' ? 'Traded the other way round, stop and target swapped' : 'Traded the other way round, original stop and target distances');
        add('Signals', way(cfg), way(c));
        for (const p of d.params) add(p.label, paramText(d, p.key, cfg.params[p.key]!), paramText(d, p.key, c.params[p.key]!));
        add('Timeframe', tfLabel(cfg.tf), tfLabel(c.tf));
        add('Session', `${clock(cfg.start)} to ${clock(cfg.end)}`, `${clock(c.start)} to ${clock(c.end)}`);
        add('ATR period', num(cfg.atrLen), num(c.atrLen));
        const [s1, s2] = [sidesOf(d, cfg)[0]!, sidesOf(d, c)[0]!];
        add('Stop-loss', stopText(d, cfg, s1), stopText(d, c, s2));
        add('Target', targetText(d, cfg, s1), targetText(d, c, s2));
        add(riskLabels(d, cfg).trailX, num(cfg.trailX), num(c.trailX));
        add('Time limit', num(cfg.limit), num(c.limit));
        add('Opposite signal', cfg.opp, c.opp);
        add('Position size', `${cfg.sizing.mode} ${num(cfg.sizing.value)}, up to ${num(cfg.sizing.maxLev)}×`, `${c.sizing.mode} ${num(c.sizing.value)}, up to ${num(c.sizing.maxLev)}×`);
        add('Extra filters', JSON.stringify(cfg.filters) === JSON.stringify(c.filters) ? '' : 'changed', '');
        return rows.length ? `<h3>What is different</h3><div class="scroll"><table class="grid"><thead><tr><th>Setting</th><th>Now</th><th>${esc(name)}</th></tr></thead><tbody>${rows.map(([k, x, y]) => `<tr><td>${esc(k)}</td><td class="wrap">${esc(x)}</td><td class="wrap">${esc(y || '–')}</td></tr>`).join('')}</tbody></table></div>` : '';
    }

    // ── Pine ──

    const pine = (): string => {
        const last = res ? res.bars.close[res.bars.n - 1]! : series ? series.bars.close[series.bars.n - 1]! : 100;
        return toPine(d, cfg, { ex: exchange(), charges: money().charges, capital: money().capital, qtyStep: series?.qtyStep ?? exchange().qtyStep, price: last, tick: series?.tick || 0.05, version: version?.name ?? (isWritten() ? undefined : 'changed settings') });
    };

    const pinePane = (): string => `<div class="prose"><p>TradingView Pine Script v6 with your current settings. Paste it into the Pine Editor, save, and add it to a ${tfEach(cfg.tf)} chart.</p>
        <div class="bar"><button type="button" class="btn primary" data-act="copy-pine">Copy Pine Script</button><button type="button" class="btn" data-act="save-pine">Download Pine Script</button></div>
        <pre class="code" tabindex="0">${esc(pine())}</pre>
        <p class="quiet">TradingView’s own candles, session and charges can differ a little from this page, so its results will not match to the last trade.${d.pair ? ' Set “Second market” in the script to the symbol you compare with.' : ''}</p></div>`;

    const fileName = (c: StrategyConfig): string => `${d.id}${c.anti ? '_anti' : ''}_${slug(marketLabel())}_${tfLabel(c.tf)}`;

    // ── events ──

    on(root, 'click', '[data-way]', (b) => {
        if ((b.dataset.way === 'anti') !== !!cfg.anti) turnRound();
    });
    on(root, 'click', '[data-act]', (b) => {
        const act = b.dataset.act!;
        if (act === 'run') void run();
        else if (act === 'toggle') {
            settingsOpen = !settingsOpen;
            $('#bt-form', root).hidden = !settingsOpen;
            b.setAttribute('aria-expanded', String(settingsOpen));
        } else if (act === 'optimize') {
            tab = 'optimize';
            drawPane();
            $('.tabs', root).scrollIntoView({ block: 'start', behavior: 'smooth' });
        } else if (act === 'reset') {
            const was = cfg;
            cfg = start();
            axes = defaultAxes(d, cfg);
            range.from = range.to = undefined;
            opt = walk = null;
            drawForm();
            const kept = Object.keys(state.money[exchange().id] ?? {}).length ? '. Capital and charges stay as you set them' : '';
            toast((version ? `Back to “${version.name}” as saved` : cfg.anti ? 'Back to the anti strategy’s default settings' : 'Back to the original settings') + kept);
            if (!sameConfig(was, cfg) || dirty || error) void run();
        } else if (act === 'guard') {
            changed({ ...cfg, anti: 'same' }, true);
            void run();
        } else if (act === 'save') void save();
        else if (act === 'export') {
            if (!res) return toast('Run the backtest first', true);
            const name = isWritten(made.cfg) ? (made.cfg.anti ? 'Anti strategy' : 'Original') : version && sameConfig(made.cfg, version.config) ? version.name : 'Changed settings';
            download(`${fileName(made.cfg)}_results.csv`, resultsCsv(d, made.cfg, made.money, res, name), 'text/csv');
            toast(dirty ? 'Downloaded the last run, without your newest changes' : 'Results downloaded');
        } else if (act === 'trades-csv') {
            if (res) download(`${fileName(made.cfg)}_trades.csv`, tradesCsv(res.trades), 'text/csv');
        } else if (act === 'market') {
            void pickMarket().then((ok) => {
                if (ok) marketChanged();
            });
        } else if (act === 'sample') void select({ kind: 'sample', symbol: 'SAMPLE' }).then(marketChanged);
        else if (act === 'charges') {
            setMoney({ charges: undefined as never });
            drawForm();
            changed(cfg, false);
        } else if (act === 'search') void search(tab as 'optimize' | 'walk');
        else if (act === 'halt') job?.job.cancel();
        else if (act === 'use' && opt?.best) useConfig({ ...apply(cfg, opt.axes, opt.best.values), fitTo: opt.cut2 });
        else if (act === 'copy-pine') void copy(pine()).then((ok) => toast(ok ? 'Pine Script copied' : 'Copying was blocked. Select the text and copy it.', !ok));
        else if (act === 'save-pine') {
            download(`${d.id}_${slug(titleOf(d, !!cfg.anti))}.pine`, pine(), 'text/plain');
            toast('Pine Script downloaded');
        } else if (act === 'drop' && version) {
            void dialog('Delete this version?', `<p>“${esc(version.name)}” will be removed from this browser. The original strategy is not affected.</p><footer><button type="button" class="btn" data-close>Keep it</button><button type="button" class="btn bad" id="dl-ok">Delete version</button></footer>`, (dlg, close) => $('#dl-ok', dlg).addEventListener('click', () => close('yes'))).then(async (yes) => {
                if (!yes) return;
                await dropVersion(version.key);
                toast('Version deleted');
                location.hash = linkTo(id, !!cfg.anti);
            });
        }
    });
    on(root, 'click', '[data-tab]', (b) => {
        tab = b.dataset.tab as Tab;
        drawPane();
    });
    on(root, 'click', '[data-step]', (b) => showTrade(selected < 0 ? res!.trades.length - 1 : selected + Number(b.dataset.step)));
    on(root, 'click', '[data-trade]', (tr) => {
        showTrade(Number(tr.dataset.trade));
        $('.bt-chart', root).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    on(root, 'click', '[data-page]', (b) => {
        page = Number(b.dataset.page);
        drawPane();
    });
    root.addEventListener('change', (e) => {
        const t = e.target as HTMLInputElement;
        if (t.id === 'bt-ver') {
            location.hash = t.value ? `#/${id}/${t.value}` : linkTo(id, !!cfg.anti);
            return;
        }
        if (t.dataset.k) {
            const r = applySetting(d, cfg, range, t.dataset.k, t.value);
            t.setAttribute('aria-invalid', String(!r));
            if (!r) return toast('That value can’t be used here', true);
            changed(r.cfg, r.redraw);
            return;
        }
        if (t.dataset.tog) return chart.toggle(t.dataset.tog as 'trades' | 'lines' | 'bands', t.checked);
        if (t.dataset.ax) {
            const a = axes[Number(t.dataset.ax)]!;
            const p = t.dataset.p as 'on' | 'min' | 'max' | 'step';
            if (p === 'on') a.on = t.checked;
            else if (Number(t.value) >= 0) a[p] = Number(t.value);
            drawPane();
            return;
        }
        const act = t.dataset.act;
        if (act === 'max') maxRuns = Number(t.value);
        else if (act === 'folds') folds = Number(t.value);
        else if (act === 'versus') versus = t.value;
        else return;
        drawPane();
    });
    root.addEventListener('toggle', (e) => {
        const g = (e.target as HTMLElement).dataset?.g;
        if (g) (e.target as HTMLDetailsElement).open ? openGroups.add(g) : openGroups.delete(g);
    }, true);
    root.addEventListener('submit', (e) => e.preventDefault());
    root.addEventListener('keydown', (e) => {
        // Typing in a box must not trigger the chart's shortcuts. Enter runs the test.
        if ((e.target as Element).matches('input, select, textarea')) {
            e.stopPropagation();
            if (e.key === 'Enter' && (e.target as HTMLElement).dataset.k) {
                (e.target as HTMLElement).blur();
                void run();
            }
        }
    });
    chart.onPick = showTrade;

    $('#bt-sample', root).hidden = !isSample();
    drawForm();
    void run();

    return () => {
        gone = true;
        job?.job.cancel();
        chart.destroy();
    };
}
