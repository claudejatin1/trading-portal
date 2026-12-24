/** Which strategies did best in each kind of market, and what the market is like right now. */
import { classify } from '../core/classify';
import { titleOf } from '../core/describe';
import { LEAST, REGIMES, REGIME_IDS, worked, type RegimeId } from '../core/regime';
import type { StrategyDef } from '../core/types';
import { ask } from '../engineClient';
import { onRun, run, runAll, stopAll } from '../runAll';
import { STRATEGIES, ensure, isSample, marketLabel, resultOf, sourceLabel, testedCount } from '../store';
import type { NowResult } from '../worker';
import { chip, filterByRegime } from './dashboard';
import { esc, fixed, fullStamp, icon, on, pct, plainPct, price, tone } from './dom';
import { pickMarket } from './picker';
import { carryWay, conditionsLink, linkTo, listLink, waysSwitch, type Figure } from './ways';

const SHOWN = 5;

const IS: Record<RegimeId, string> = {
    up: 'in a strong uptrend',
    down: 'in a strong downtrend',
    side: 'moving sideways',
    hiVol: 'volatility is high',
    loVol: 'volatility is low',
    volUp: 'volume is expanding',
    volDn: 'volume is low',
};

function best(id: RegimeId, anti: boolean): { d: StrategyDef; n: number; win: number; pf: number; r: number }[] {
    return STRATEGIES.flatMap((d) => {
        const g = resultOf(d.id, anti)?.summary.regimes[id];
        return g && worked(g) ? [{ d, n: g.trades, win: g.winRate, pf: g.profitFactor, r: g.expectancyR }] : [];
    }).sort((a, b) => b.r - a.r);
}

export function conditionsPage(view: HTMLElement, against: boolean): () => void {
    let anti = against;
    let gone = false;
    let now: NowResult | null = null;
    let nowText = '';
    let tick = 0;
    let turn = 0;

    const card = (id: RegimeId): string => {
        const list = best(id, anti);
        const live = now?.regimes.includes(id) ?? false;
        const made = STRATEGIES.filter((d) => d.good.includes(id));
        const tested = testedCount(anti);
        const body = !tested
            ? anti
                ? '<p class="quiet">Not tested the other way round on this market yet.</p>'
                : `<p class="quiet">Not tested on this market yet. These ${made.length} are built for it:</p><p class="links">${made.slice(0, 8).map((d) => `<a href="#/${d.id}">${esc(d.name)}</a>`).join(', ')}${made.length > 8 ? ` and ${made.length - 8} more` : ''}</p>`
            : !list.length
              ? `<p class="quiet">${tested < 90 ? `Only ${tested} of 100 tested so far, and none` : `No ${anti ? 'anti strategy' : 'strategy'}`} made money here over at least ${LEAST} trades.</p>`
              : `<table class="grid slim"><thead><tr><th>Strategy</th><th class="num">Average trade</th><th class="num">Win rate</th><th class="num">Profit factor</th><th class="num">Trades</th></tr></thead><tbody>${list
                    .slice(0, SHOWN)
                    .map((x) => `<tr data-open="${x.d.id}"><td class="name"><a href="${linkTo(x.d.id, anti)}">${esc(titleOf(x.d, anti))}</a> ${chip(classify(resultOf(x.d.id, anti)!.summary))}</td><td class="num up">${fixed(x.r)} R</td><td class="num">${plainPct(x.win, 0)}</td><td class="num">${fixed(x.pf)}</td><td class="num">${x.n}</td></tr>`)
                    .join('')}</tbody></table>${list.length > SHOWN ? `<button type="button" class="link" data-regime="${id}">See all ${list.length} that made money here</button>` : ''}`;
        return `<section class="cond${live ? ' live' : ''}"><h2>${REGIMES[id].label}${live ? ' <span class="chip now">Now</span>' : ''}</h2><p class="quiet">${esc(REGIMES[id].how)}</p>${body}</section>`;
    };

    const figure = (way: boolean): Figure => {
        const n = testedCount(way);
        return { text: n ? `${n} tested` : 'Not tested' };
    };

    const draw = (): void => {
        const trend = now?.regimes.find((r) => r === 'up' || r === 'down' || r === 'side');
        const rest = now?.regimes.filter((r) => r !== trend) ?? [];
        const order = [...REGIME_IDS].sort((a, b) => Number(now?.regimes.includes(b) ?? false) - Number(now?.regimes.includes(a) ?? false));
        view.innerHTML = `<section id="head"><div class="title"><h1>Market conditions</h1><p>Which ${anti ? 'anti strategies' : 'strategies'} made the most per trade in each kind of market, on ${esc(marketLabel())} (${esc(sourceLabel())}), after charges.</p></div>
            <div class="acts"><button type="button" class="btn market" data-act="market"><b>${esc(marketLabel())}</b>${icon('down')}</button>${
                run.running ? '<button type="button" class="btn" data-act="stop">Stop</button>' : testedCount(anti) < 90 ? '<button type="button" class="btn primary" data-act="run">Test all 100</button>' : ''
            }</div>
            ${run.running || run.error ? `<div class="progress${run.error ? ' bad' : ''}" role="status"><div style="width:${Math.max(2, run.progress * 100).toFixed(1)}%"></div><span>${esc(run.error || run.text)}</span></div>` : ''}
            ${isSample() ? '<p class="warnbar">Sample data: these prices are made up. The results show how the page works and say nothing about real performance.</p>' : ''}
            ${waysSwitch(anti, figure(false), figure(true))}</section>
            <section class="nowbar">${
                now
                    ? `<p><b>${esc(marketLabel())} is ${IS[trend ?? 'side']}</b>${rest.length ? `, and ${rest.map((r) => IS[r]).join(' and ')}` : ', with normal volatility and volume'}.</p><p class="quiet">${price(now.price, tick)}, <span class="${tone(now.change24)}">${pct(now.change24)}</span> in 24 hours. Read from the hourly candle that started ${fullStamp(now.time)} IST.</p>`
                    : `<p class="quiet">${esc(nowText || 'Reading the market')}</p>`
            }</section>
            <div class="conds">${order.map(card).join('')}</div>
            <p class="quiet note">These are past results picked from 100 strategies, so some of the leaders were lucky. Open a strategy and check its unseen data before relying on it.</p>`;
    };

    async function read(): Promise<void> {
        const mine = ++turn;
        now = null;
        nowText = '';
        try {
            const s = await ensure(60, false, (t, p) => {
                const line = view.querySelector('.nowbar .quiet');
                if (!gone && mine === turn && !now && line) line.textContent = p.total ? `${t}, ${Math.round((p.done / p.total) * 100)}%` : t;
            });
            const r = await ask<NowResult>({ type: 'now', tf: 60 });
            if (gone || mine !== turn) return;
            tick = s.tick;
            now = r;
        } catch (e) {
            if (gone || mine !== turn) return;
            nowText = e instanceof Error ? e.message : String(e);
        }
        draw();
    }

    draw();
    void read();
    carryWay(anti);

    on(view, 'click', '[data-way]', (b) => {
        const next = b.dataset.way === 'anti';
        if (next === anti) return;
        anti = next;
        history.replaceState(null, '', conditionsLink(anti));
        carryWay(anti);
        draw();
        view.querySelector<HTMLButtonElement>('.ways [aria-pressed="true"]')?.focus();
    });
    on(view, 'click', '[data-act]', (b) => {
        if (b.dataset.act === 'run') void runAll();
        else if (b.dataset.act === 'stop') stopAll();
        else
            void pickMarket().then((ok) => {
                if (!ok || gone) return;
                void read();
                draw();
            });
    });
    on(view, 'click', '[data-regime]', (b) => {
        filterByRegime(b.dataset.regime as RegimeId);
        location.hash = listLink(anti);
    });
    on(view, 'click', 'tr[data-open]', (tr, e) => {
        if (!(e.target as Element).closest('a')) location.hash = linkTo(tr.dataset.open!, anti);
    });
    const off = onRun(draw, 400);
    return () => {
        gone = true;
        off();
    };
}
