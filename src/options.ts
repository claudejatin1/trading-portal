import { contractSymbol, expiryDay, hasExpired, isMarkSymbol, type DeltaMarket, type DeltaProvider } from './deltaProvider';
import { parseTicker, type Ticker } from './markets';
import { formatPrice } from './broker';

type Json = Record<string, unknown>;

/** Delta Exchange India lists options on these. */
const UNDERLYINGS = ['BTC', 'ETH', 'XAUT'];
/** The first expiry Delta's API still has. */
const FIRST_EXPIRY = '2023-12-28';
const DAY = 86_400_000;
const REFRESH_MS = 5000;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayLabel = (day: string, year = false) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year && { year: 'numeric' }), timeZone: 'UTC' });
const strikeText = (n: number) => n.toLocaleString('en-US');
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One side of a strike. */
interface Leg {
    symbol: string;
    tick: number;
    /** Live contracts. */
    ticker?: Ticker;
    /** Expired contracts: the payout, null while Delta has not published it. */
    settled?: number | null;
}
interface Strike {
    strike: number;
    call?: Leg;
    put?: Leg;
}

function toStrikes(legs: { strike: number; type: 'call' | 'put'; leg: Leg }[]): Strike[] {
    const rows = new Map<number, Strike>();
    for (const { strike, type, leg } of legs) {
        const row = rows.get(strike) ?? { strike };
        row[type] = leg;
        rows.set(strike, row);
    }
    return [...rows.values()].sort((a, b) => a.strike - b.strike);
}

/** The underlying's settlement price, worked out from any contract that paid out. */
function settlementOf(rows: Strike[]): number | null {
    for (const r of rows) {
        if (r.call?.settled) return r.strike + r.call.settled;
        if (r.put?.settled) return r.strike - r.put.settled;
    }
    return null;
}

/**
 * The option chain: current contracts with live prices by expiry, or every contract that
 * expired on a chosen day with what it paid out. Clicking a price opens that contract.
 */
export class OptionsPanel {
    private underlying = 'BTC';
    private mode: 'current' | 'expired' = 'current';
    /** Selected expiry in each mode, `YYYY-MM-DD`. */
    private expiry = '';
    private expiredDay = isoDay(Date.now() - (new Date().getUTCHours() >= 13 ? 0 : DAY));
    private live = new Map<string, { strike: number; type: 'call' | 'put'; leg: Leg }>();
    private expired: Strike[] = [];
    private active = '';
    private request = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly provider: DeltaProvider,
        private readonly btn: HTMLElement,
        private readonly pop: HTMLElement,
        private readonly onPick: (symbol: string) => void,
    ) {
        pop.innerHTML = `<div class="opt-tools">
                <div class="tabs" data-tabs="underlying">${UNDERLYINGS.map((u) => `<button type="button" data-underlying="${u}">${u}</button>`).join('')}</div>
                <div class="tabs" data-tabs="mode"><button type="button" data-mode="current">Current</button><button type="button" data-mode="expired">Expired</button></div>
            </div>
            <div class="opt-expiry" data-el="expiries"></div>
            <form class="opt-expiry opt-day" data-el="day"><button type="button" data-step="-1" aria-label="Previous day">‹</button>
                <label>Expired on <input type="date" min="${FIRST_EXPIRY}" required /></label><button type="button" data-step="1" aria-label="Next day">›</button></form>
            <div class="opt-chain" data-el="chain"></div>
            <div class="markets-foot" data-el="foot"></div>`;
        btn.addEventListener('click', () => this.setOpen(pop.hidden));
        document.addEventListener('pointerdown', (e) => {
            const t = e.target as Node;
            if (!pop.hidden && !pop.contains(t) && !btn.contains(t)) this.setOpen(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !pop.hidden) this.setOpen(false);
        });
        pop.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') e.stopPropagation(); // keep chart shortcuts out
        });
        pop.addEventListener('click', (e) => this.onClick(e.target as HTMLElement));
        this.el('day').addEventListener('submit', (e) => e.preventDefault());
        this.dayInput.addEventListener('change', () => this.setDay(this.dayInput.value));
    }

    /** Highlight the contract on the chart, and open on its chain next time. */
    setActive(symbol: string): void {
        this.active = contractSymbol(symbol);
        for (const b of this.pop.querySelectorAll<HTMLElement>('[data-symbol]')) b.classList.toggle('on', b.dataset.symbol === this.active);
    }

    private el(name: string): HTMLElement {
        return this.pop.querySelector<HTMLElement>(`[data-el="${name}"]`)!;
    }
    private get dayInput(): HTMLInputElement {
        return this.pop.querySelector<HTMLInputElement>('input[type="date"]')!;
    }

    private setOpen(open: boolean): void {
        this.pop.hidden = !open;
        this.btn.setAttribute('aria-expanded', String(open));
        if (!open) {
            this.request++;
            if (this.timer) clearTimeout(this.timer);
            return;
        }
        const top = Math.round(this.btn.getBoundingClientRect().bottom + 6);
        this.pop.style.top = `${top}px`;
        this.pop.style.setProperty('--pop-top', `${top + 10}px`);
        void this.load();
    }

    private onClick(t: HTMLElement): void {
        const b = t.closest<HTMLElement>('button');
        if (!b) return;
        const { underlying, mode, expiry, step, symbol } = b.dataset;
        if (symbol) {
            this.onPick(symbol);
            this.setOpen(false);
        } else if (underlying && underlying !== this.underlying) {
            this.underlying = underlying;
            this.expiry = '';
            this.live.clear();
            void this.load();
        } else if (mode && mode !== this.mode) {
            this.mode = mode as typeof this.mode;
            void this.load();
        } else if (expiry) {
            this.expiry = expiry;
            this.renderCurrent(true);
        } else if (step) this.setDay(isoDay(Date.parse(this.expiredDay) + Number(step) * DAY));
        else if ('retry' in b.dataset) void this.load();
    }

    private setDay(day: string): void {
        if (!day || day < FIRST_EXPIRY || day > isoDay(Date.now())) {
            this.dayInput.value = this.expiredDay;
            return;
        }
        this.expiredDay = day;
        void this.load();
    }

    private async load(): Promise<void> {
        const id = ++this.request;
        if (this.timer) clearTimeout(this.timer);
        for (const b of this.pop.querySelectorAll<HTMLElement>('[data-underlying]')) b.classList.toggle('on', b.dataset.underlying === this.underlying);
        for (const b of this.pop.querySelectorAll<HTMLElement>('[data-mode]')) b.classList.toggle('on', b.dataset.mode === this.mode);
        this.el('expiries').hidden = this.mode !== 'current';
        this.el('day').hidden = this.mode !== 'expired';
        this.dayInput.value = this.expiredDay;
        this.dayInput.max = isoDay(Date.now());
        this.pop.querySelector<HTMLButtonElement>('[data-step="1"]')!.disabled = this.expiredDay >= isoDay(Date.now());
        this.pop.querySelector<HTMLButtonElement>('[data-step="-1"]')!.disabled = this.expiredDay <= FIRST_EXPIRY;
        if (this.mode === 'expired' || !this.live.size) {
            this.el('expiries').innerHTML = '';
            this.el('chain').innerHTML = '<div class="empty">Loading contracts…</div>';
            this.el('foot').textContent = '';
        }
        try {
            if (this.mode === 'expired') {
                const list = await this.provider.expiredOptions(this.underlying, this.expiredDay);
                if (id !== this.request) return;
                this.expired = toStrikes(
                    list.map((m) => ({ strike: m.option!.strike, type: m.option!.type, leg: { symbol: m.symbol, tick: m.tickSize ?? 0.1, settled: m.option!.settled } })),
                );
                this.renderExpired();
            } else {
                await this.pullTickers();
                if (id !== this.request) return;
                this.renderCurrent(true);
                this.queueRefresh(id);
            }
        } catch (e) {
            if (id !== this.request) return;
            this.el('chain').innerHTML = `<div class="empty">Could not load the contracts (${esc(errText(e))}). <button type="button" class="link" data-retry>Try again</button></div>`;
        }
    }

    /** Fetch live tickers: every expiry, or just `day` to refresh the one on screen. */
    private async pullTickers(day = ''): Promise<void> {
        const underlying = this.underlying;
        const q = new URLSearchParams({ contract_types: 'call_options,put_options', underlying_asset_symbols: underlying });
        if (day) q.set('expiry_date', day.split('-').reverse().join('-'));
        const list = ((await this.provider.get(`/v2/tickers?${q}`)) as Json)?.result;
        if (!Array.isArray(list)) throw new Error('unexpected answer');
        if (underlying !== this.underlying) return;
        if (!day) this.live.clear();
        for (const raw of list as Json[]) {
            const ticker = parseTicker(raw);
            const strike = Number(raw.strike_price);
            if (!ticker || !Number.isFinite(strike)) continue;
            this.live.set(ticker.symbol, {
                strike,
                type: raw.contract_type === 'call_options' ? 'call' : 'put',
                leg: { symbol: ticker.symbol, tick: Number(raw.tick_size) || 0.1, ticker },
            });
        }
    }

    private queueRefresh(id: number): void {
        this.timer = setTimeout(async () => {
            if (id !== this.request) return;
            if (document.visibilityState === 'visible') {
                await this.pullTickers(this.expiry).catch(() => {}); // keep the last prices and try again
                if (id !== this.request) return;
                this.renderCurrent(false);
            }
            this.queueRefresh(id);
        }, REFRESH_MS);
    }

    private renderCurrent(scroll: boolean): void {
        const byDay = new Map<string, { strike: number; type: 'call' | 'put'; leg: Leg }[]>();
        for (const c of this.live.values()) {
            const day = expiryDay(c.leg.symbol);
            (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(c);
        }
        const days = [...byDay.keys()].sort();
        if (!days.length) {
            this.el('expiries').innerHTML = '';
            this.el('chain').innerHTML = `<div class="empty">No current ${this.underlying} contracts.</div>`;
            this.el('foot').textContent = '';
            return;
        }
        if (!byDay.has(this.expiry)) this.expiry = byDay.has(expiryDay(this.active)) && this.live.has(this.active) ? expiryDay(this.active) : days[0]!;
        this.el('expiries').innerHTML = days.map((d) => `<button type="button" data-expiry="${d}" class="${d === this.expiry ? 'on' : ''}">${dayLabel(d)}</button>`).join('');
        const contracts = byDay.get(this.expiry)!;
        const rows = toStrikes(contracts);
        const spot = contracts.find((c) => c.leg.ticker?.spot != null)?.leg.ticker?.spot ?? null;
        this.renderChain(rows, spot, scroll, `${this.underlying} spot`);
        this.el('foot').textContent = `${contracts.length} contracts expiring ${dayLabel(this.expiry, true)}. Mark prices, updated every 5 seconds.`;
        if (scroll) this.el('expiries').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    private renderExpired(): void {
        const rows = this.expired;
        const n = rows.reduce((s, r) => s + (r.call ? 1 : 0) + (r.put ? 1 : 0), 0);
        if (!n) {
            this.el('chain').innerHTML = `<div class="empty">No ${this.underlying} contracts expired on ${dayLabel(this.expiredDay, true)}. Try another day.</div>`;
            this.el('foot').textContent = '';
            return;
        }
        this.renderChain(rows, settlementOf(rows), true, `${this.underlying} settled at`);
        this.el('foot').textContent = `${n} contracts expired ${dayLabel(this.expiredDay, true)}. Prices are what each one paid at settlement.`;
    }

    private renderChain(rows: Strike[], spot: number | null, scroll: boolean, spotLabel: string): void {
        const ended = this.mode === 'expired';
        const leg = (l: Leg | undefined, side: 'call' | 'put', itm: boolean): string => {
            const extra = ended ? 0 : 3;
            if (!l) return `<td class="opt-none" colspan="${extra + 1}">–</td>`;
            const price = ended ? l.settled : l.ticker?.mark ?? l.ticker?.last;
            const t = l.ticker;
            const cells = ended
                ? []
                : [
                      `<td class="opt-wide">${t?.turnoverUsd ? '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(t.turnoverUsd) : '–'}</td>`,
                      `<td>${t?.iv != null ? `${(t.iv * 100).toFixed(1)}%` : '–'}</td>`,
                      `<td class="opt-wide">${t?.delta != null ? t.delta.toFixed(2).replace(/^-(0\.00)$/, '$1') : '–'}</td>`,
                  ];
            const px = `<td class="opt-px${itm ? ' itm' : ''}"><button type="button" data-symbol="${esc(l.symbol)}" title="Open ${esc(l.symbol)}" class="${l.symbol === this.active ? 'on' : ''}">${price != null ? formatPrice(price, l.tick) : '–'}</button></td>`;
            return side === 'call' ? cells.join('') + px : px + cells.reverse().join('');
        };
        const span = ended ? 3 : 9;
        const spotRow = spot != null ? `<tr class="opt-spot"><td colspan="${span}"><span>${spotLabel} ${spot.toLocaleString('en-US', { maximumFractionDigits: 2 })}</span></td></tr>` : '';
        let placed = spot == null;
        let body = '';
        for (const r of rows) {
            if (!placed && r.strike > spot!) {
                body += spotRow;
                placed = true;
            }
            body += `<tr>${leg(r.call, 'call', spot != null && r.strike < spot)}<th scope="row">${strikeText(r.strike)}</th>${leg(r.put, 'put', spot != null && r.strike > spot)}</tr>`;
        }
        if (!placed) body += spotRow;
        const heads = ['<th class="opt-wide">Volume</th>', '<th>IV</th>', '<th class="opt-wide">Delta</th>'];
        const head = ended ? '<th>Call paid</th><th>Strike</th><th>Put paid</th>' : `${heads.join('')}<th>Call</th><th>Strike</th><th>Put</th>${[...heads].reverse().join('')}`;
        const chain = this.el('chain');
        // Rebuilding the table under a finger or key focus would drop the press, so wait for the next refresh.
        if (!scroll && chain.querySelector('button:active, button:focus-visible')) return;
        const top = chain.scrollTop;
        chain.innerHTML = `<table class="opt-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
        if (scroll) (chain.querySelector('button.on') ?? chain.querySelector('.opt-spot'))?.scrollIntoView({ block: 'center' });
        else chain.scrollTop = top;
    }
}

/** The side panel for the contract on the chart, in place of the order ticket. */
export function contractDetails(m: DeltaMarket, t: Ticker | undefined): string {
    const o = m.option!;
    const tick = m.tickSize ?? 0.1;
    const ended = hasExpired(m);
    const px = (v: number | undefined | null) => (v != null ? formatPrice(v, tick) : '–');
    const when = (ms: number) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const rows: [string, string][] = [
        ['Strike', strikeText(o.strike)],
        ['Contract size', `${m.contractValue} ${m.baseAsset ?? ''}`],
        ...(o.launch ? ([['Listed', when(o.launch)]] as [string, string][]) : []),
        [ended ? 'Expired' : 'Expires', when(o.expiry)],
    ];
    if (ended) {
        rows.push(['Settled at', o.settled != null ? px(o.settled) : 'Settling']);
        if (o.settled) rows.push([`${m.baseAsset} at expiry`, (o.type === 'call' ? o.strike + o.settled : o.strike - o.settled).toLocaleString('en-US', { maximumFractionDigits: 2 })]);
    } else {
        const g = (v: number | undefined, d: number) => (v != null ? v.toFixed(d) : '–');
        rows.push(
            [`${m.baseAsset} spot`, t?.spot != null ? t.spot.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '–'],
            ['Bid / ask', `${px(t?.bid)} / ${px(t?.ask)}`],
            ['Open interest', t?.oiUsd != null ? `$${Math.round(t.oiUsd).toLocaleString('en-US')}` : '–'],
            ['Gamma', g(t?.gamma, 5)],
            ['Theta', g(t?.theta, 2)],
            ['Vega', g(t?.vega, 2)],
        );
    }
    const mark = isMarkSymbol(m.symbol);
    return `<h2 class="side-title">${o.type === 'call' ? 'Call' : 'Put'} option</h2>
        <dl class="ticket-est">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
        <div class="opt-price-type"><span>Candles from</span><div class="tabs"><button type="button" data-price-type="traded" class="${mark ? '' : 'on'}">Trades</button><button type="button" data-price-type="mark" class="${mark ? 'on' : ''}">Mark price</button></div></div>
        <p class="ticket-note">${mark ? 'Mark price is Delta’s own fair value, so it moves even when nobody trades.' : 'Quiet contracts have gaps and flat candles. Mark price fills those in.'} Paper trading is not available for options.</p>`;
}
