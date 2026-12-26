import './styles.css';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { PineEngine } from '@luxalgo/vela-pinets';
import { DeltaProvider, chartSymbol, contractSymbol, describe, hasExpired, isMarkSymbol, isOptionSymbol, type DeltaMarket } from './deltaProvider';
import { deltaSocket } from './deltaSocket';
import { MarketStore, type Ticker } from './markets';
import { PaperBroker, formatMoney, formatPrice, signedMoney, type Instrument, type OrderType, type Side } from './broker';
import { RecentTrades } from './recentTrades';
import { TradeLinesController } from './tradeLines';
import { installPineEditor } from './pineEditor';
import { OptionsPanel, contractDetails } from './options';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Delta Exchange India's REST API allows cross-origin browser calls, so it is used directly. */
const DELTA_API = 'https://api.india.delta.exchange';
/** Backup: the ChartBE proxy (Delta REST under /delta). `?api=` overrides it. */
const apiBase = (
    new URLSearchParams(location.search).get('api') ||
    (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
    'https://chartbe.onrender.com'
).replace(/\/$/, '');

const FAV_KEY = 'trading-portal.favorites';
/** Candles per history request, and the most a chart will hold. */
const HISTORY_PAGE = 500;
const HISTORY_CAP = 200_000;
const SYM_KEY = 'trading-portal.symbol';

const delta = new DeltaProvider([DELTA_API, apiBase + '/delta']);
const store = new MarketStore(delta);

// ── toasts + activity log ────────────────────────────────────────────────────────────

function toast(message: string, tone: 'good' | 'bad' | 'info' = 'info', ms = 3500): void {
    const el = document.createElement('div');
    el.className = `toast ${tone}`;
    el.textContent = message;
    $('#toasts').append(el);
    setTimeout(() => el.remove(), ms);
}

function log(message: string, tone?: string): void {
    const li = document.createElement('li');
    const t = document.createElement('time');
    t.textContent = new Date().toLocaleTimeString([], { hour12: false });
    const m = document.createElement('span');
    m.textContent = message;
    if (tone === 'good' || tone === 'bad') m.className = tone;
    li.append(t, m);
    const logEl = $('#log');
    logEl.prepend(li);
    while (logEl.childElementCount > 300) logEl.lastElementChild!.remove();
}

// ── connection status ────────────────────────────────────────────────────────────────

const statusEl = $('#status');
function setStatus(kind: 'live' | 'poll' | 'down', text: string): void {
    statusEl.className = `status ${kind === 'live' ? 'live' : kind === 'down' ? 'down' : ''}`;
    statusEl.querySelector('span')!.textContent = text;
}
deltaSocket.onStatus((on) => setStatus(on ? 'live' : 'poll', on ? 'Live · WebSocket' : 'Live · polling'));

// ── broker ───────────────────────────────────────────────────────────────────────────

function instrument(symbol: string): Instrument | undefined {
    const m = store.bySymbol.get(symbol);
    if (!m) return undefined;
    return {
        symbol,
        tickSize: m.tickSize ?? 0.01,
        contractValue: m.contractValue,
        currency: m.quoteAsset ?? 'USD',
        maxLeverage: Math.max(1, m.maxLeverage ?? 1),
        fee: m.takerFee ?? 0.0005,
    };
}

const broker = new PaperBroker(instrument, (s) => store.price(s));
broker.onEvent = (e) => {
    log(e.message, e.tone);
    if (e.type === 'rejected' || e.type.startsWith('position_') || e.type === 'order_placed') toast(e.message, e.tone);
};

// ── boot ─────────────────────────────────────────────────────────────────────────────

installPineEditor();

let ws: VelaWorkspace;
let lines: TradeLinesController;
let active = '';

async function boot(): Promise<void> {
    try {
        await store.load();
    } catch (e) {
        setStatus('down', 'Offline');
        $('#markets-list').innerHTML = `<div class="empty">Could not reach the market data API (${esc(e instanceof Error ? e.message : String(e))}). Check your connection and reload.</div>`;
        return;
    }
    const hash = decodeURIComponent(location.hash.slice(1)).toUpperCase();
    const saved = localStorage.getItem(SYM_KEY) ?? '';
    for (const s of new Set([hash, saved])) {
        if (!isOptionSymbol(s)) continue;
        if (await store.loadOption(s).then(() => true, () => false)) break;
    }
    active = [hash, saved, 'BTCUSD'].find((s) => s && store.bySymbol.has(s)) ?? store.markets[0]!.symbol;

    ws = new VelaWorkspace('#chart', {
        layout: false,
        // Full screen keeps the toolbars, drawing tools and panels; the page enlarges the chart.
        fullscreenKeepsChrome: true,
        symbol: chartSymbol(active),
        timeframe: '15',
        theme: 'dark',
        live: true,
        // Load 500 candles at a time: the first page on open, then another 500 older ones
        // whenever the left edge of the view nears the oldest loaded candle.
        bars: HISTORY_CAP,
        history: { mode: 'paged', pageBars: HISTORY_PAGE, edgeBars: 50 },
        providers: { delta: () => delta },
        engines: { pine: () => new PineEngine() },
    });
    lines = new TradeLinesController(ws.chart, $('#chart'), broker);
    // The chart's own symbol search can switch markets too: follow it.
    ws.on('state:changed', () => {
        const raw = ws.active.symbol;
        const sym = raw.replace(/^.*:/, '').toUpperCase();
        if (!sym || sym === active) return;
        if (isOptionSymbol(sym)) {
            // Typed without the provider name, the chart can't find the contract by itself.
            if (!raw.includes(':')) ws.active.setSymbol(chartSymbol(sym));
            void selectOption(sym, false);
        } else if (store.bySymbol.has(sym)) select(sym, false);
    });
    // Vela's full screen only hides its own bars and keeps the size of its container, so
    // the page makes the chart cover the window (and the screen, where the browser allows).
    ws.on('fullscreen:changed', ({ on }) => setPageFullscreen(on));
    // Vela turns full screen off in its phone layout (chart under 640px wide), so the page
    // adds its own button there; the chart keeps Vela's compact bar.
    const fsBtn = $<HTMLButtonElement>('#mobile-fs');
    fsBtn.addEventListener('click', () => setPageFullscreen(!document.body.classList.contains('chart-fullscreen')));
    const chartEl = $('#chart');
    new ResizeObserver(() => {
        fsBtn.hidden = chartEl.getBoundingClientRect().width >= 640;
    }).observe(chartEl);
    // Leaving the browser's full screen (Esc, F11, Android back) leaves the chart's too.
    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement && document.body.classList.contains('chart-fullscreen')) setPageFullscreen(false);
    });
    Object.assign(window as object, { workspace: ws, broker, store, deltaSocket });

    buildMarketRows();
    select(active, false);
    store.onChange(onTickers);
    renderAccount();
}

/** Make the chart cover the window (and the screen where allowed), or restore the layout. */
function setPageFullscreen(on: boolean): void {
    if (document.body.classList.contains('chart-fullscreen') === on) return;
    document.body.classList.toggle('chart-fullscreen', on);
    const btn = document.querySelector<HTMLButtonElement>('#mobile-fs');
    if (btn) {
        btn.setAttribute('aria-pressed', String(on));
        btn.title = on ? 'Exit full screen' : 'Full screen';
        btn.textContent = on ? '⤡' : '⤢';
    }
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    // Keep Vela's own state in step (it ignores the call in its phone layout).
    if (ws && ws.fullscreen !== on) ws.setFullscreen(on);
    requestAnimationFrame(() => ws?.resize());
}

// ── selecting a market ───────────────────────────────────────────────────────────────

const trades = new RecentTrades(delta, $('#trades'));
trades.onPickPrice = (p) => {
    if (ticket.type === 'market') setType('limit');
    priceIn.value = String(p);
    renderTicket();
};

/** Load an option contract, then select it. A later choice made meanwhile wins. */
let optionRequest = 0;
async function selectOption(symbol: string, moveChart = true): Promise<void> {
    const id = ++optionRequest;
    try {
        await store.loadOption(symbol);
    } catch (e) {
        if (id === optionRequest) toast(`Could not load ${symbol}: ${e instanceof Error ? e.message : String(e)}`, 'bad');
        return;
    }
    if (id === optionRequest) select(symbol, moveChart);
}

function select(symbol: string, moveChart = true): void {
    const m = store.bySymbol.get(symbol);
    if (!m) return;
    const isOption = m.kind === 'option';
    optionRequest++;
    if (!isOption) store.unloadOption();
    const changed = symbol !== active || !broker.activeSymbol;
    active = symbol;
    broker.activeSymbol = symbol;
    $<HTMLAnchorElement>('#backtest-link').href = `backtest/#${encodeURIComponent(symbol)}`;
    $<HTMLAnchorElement>('#strategies-link').href = `strategies/?symbol=${encodeURIComponent(isOption ? `${m.baseAsset}USD` : symbol)}`;
    if (moveChart && ws.active.symbol.replace(/^.*:/, '').toUpperCase() !== symbol) ws.active.setSymbol(chartSymbol(symbol));
    localStorage.setItem(SYM_KEY, symbol);
    history.replaceState(null, '', `${location.pathname}${location.search}#${encodeURIComponent(symbol)}`);
    document.title = `${symbol} · Trading Portal`;
    for (const row of rowEls.values()) row.classList.toggle('active', row.dataset.sym === symbol);
    trades.setMarket(contractSymbol(symbol), m.tickSize ?? 0.01, hasExpired(m));
    $('#ticket').hidden = isOption;
    $('#contract').hidden = !isOption;
    options.setActive(symbol);
    if (changed) {
        const last = store.price(symbol);
        priceIn.value = ticket.type !== 'market' && last != null ? String(broker.roundPrice(last, symbol)) : '';
        tpIn.value = '';
        slIn.value = '';
        const maxLev = Math.max(1, m.maxLeverage ?? 1);
        levRange.max = levIn.max = String(maxLev);
        setLeverage(Math.min(ticket.leverage, maxLev));
    }
    $('#pair-symbol').textContent = symbol;
    $('#pair-desc').textContent = describe(m);
    $('#t-quote').textContent = m.quoteAsset ?? '';
    $('#t-unit').textContent = m.kind === 'spot' ? m.baseAsset ?? 'units' : 'contracts';
    qtyIn.step = m.kind === 'spot' ? 'any' : '1';
    qtyIn.min = m.kind === 'spot' ? '0' : '1';
    renderHeader();
    renderTicket();
    lines?.invalidate();
}

// ── header ───────────────────────────────────────────────────────────────────────────

let lastHeaderPrice = NaN;
function renderHeader(): void {
    const t = store.get(active);
    const m = store.bySymbol.get(active);
    if (m?.option) return renderOptionHeader(m, t);
    if (!t || !m) return;
    const tick = m.tickSize ?? 0.01;
    const lastEl = $('#pair-last');
    lastEl.textContent = formatPrice(t.last, tick);
    lastEl.className = `pair-last ${t.last > lastHeaderPrice ? 'up' : t.last < lastHeaderPrice ? 'down' : t.change >= 0 ? 'up' : 'down'}`;
    lastHeaderPrice = t.last;
    const stats: [string, string, string?][] = [
        ['24h change', `${t.change >= 0 ? '+' : ''}${t.change.toFixed(2)}%`, t.change >= 0 ? 'up' : 'down'],
        ['24h high', formatPrice(t.high, tick)],
        ['24h low', formatPrice(t.low, tick)],
        ['24h volume', compactUsd(t.turnoverUsd)],
    ];
    if (m.kind === 'perp') {
        if (t.mark != null) stats.push(['Mark', formatPrice(t.mark, tick)]);
        if (t.funding != null) stats.push(['Funding', `${t.funding.toFixed(4)}%`, t.funding >= 0 ? 'up' : 'down']);
        if (t.oiUsd != null) stats.push(['Open interest', compactUsd(t.oiUsd)]);
    }
    $('#pair-stats').innerHTML = stats.map(([k, v, c]) => `<div><dt>${k}</dt><dd class="${c ?? ''}">${esc(v)}</dd></div>`).join('');
}

function renderOptionHeader(m: DeltaMarket, t: Ticker | undefined): void {
    const o = m.option!;
    const tick = m.tickSize ?? 0.01;
    const ended = hasExpired(m);
    const price = ended ? o.settled : isMarkSymbol(m.symbol) ? t?.mark : t?.last;
    const lastEl = $('#pair-last');
    lastEl.textContent = price != null ? formatPrice(price, tick) : '–';
    lastEl.className = 'pair-last';
    const stats: [string, string][] = ended
        ? [['Settled at', o.settled != null ? formatPrice(o.settled, tick) : 'Settling'], ['Status', 'Expired']]
        : [
              ['Mark', t?.mark != null ? formatPrice(t.mark, tick) : '–'],
              ['IV', t?.iv != null ? `${(t.iv * 100).toFixed(1)}%` : '–'],
              ['Delta', t?.delta != null ? t.delta.toFixed(3) : '–'],
              ['24h volume', compactUsd(t?.turnoverUsd ?? NaN)],
          ];
    $('#pair-stats').innerHTML = stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
    $('#contract').innerHTML = contractDetails(m, t);
}

function compactUsd(n: number, digits = 2): string {
    if (!Number.isFinite(n)) return '–';
    return '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: digits }).format(n);
}

// ── markets list ─────────────────────────────────────────────────────────────────────

const favorites = new Set<string>(JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]') as string[]);
const rowEls = new Map<string, HTMLElement>();
let filter: 'all' | 'fav' | 'perp' | 'spot' = 'all';
let sortKey: 'symbol' | 'last' | 'change' | 'turnover' = 'turnover';
let sortDesc = true;
const listEl = $('#markets-list');

function buildMarketRows(): void {
    listEl.innerHTML = '';
    for (const m of store.markets) {
        const row = document.createElement('div');
        row.className = 'mk-row';
        row.dataset.sym = m.symbol;
        row.title = describe(m);
        row.innerHTML = `<button type="button" class="star" aria-label="Favorite">★</button><span class="sym"></span><span class="px"></span><span class="chg"></span><span class="vol muted"></span>`;
        const sym = row.querySelector('.sym')!;
        sym.textContent = m.symbol;
        if (m.kind === 'spot') sym.insertAdjacentHTML('beforeend', '<small>SPOT</small>');
        row.querySelector('.star')!.classList.toggle('on', favorites.has(m.symbol));
        rowEls.set(m.symbol, row);
        updateRow(m.symbol);
    }
    renderList();
}

listEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>('.mk-row');
    if (!row) return;
    const sym = row.dataset.sym!;
    if (target.closest('.star')) {
        if (favorites.has(sym)) favorites.delete(sym);
        else favorites.add(sym);
        localStorage.setItem(FAV_KEY, JSON.stringify([...favorites]));
        target.classList.toggle('on', favorites.has(sym));
        if (filter === 'fav') renderList();
        return;
    }
    select(sym);
    setMarketsOpen(false);
});

// ── pair dropdown ────────────────────────────────────────────────────────────────────

const pairBtn = $<HTMLButtonElement>('#pair-btn');
const marketsPop = $('#markets-pop');
function setMarketsOpen(open: boolean): void {
    marketsPop.hidden = !open;
    pairBtn.setAttribute('aria-expanded', String(open));
    pairBtn.classList.toggle('open', open);
    if (open) {
        // Drop down from the pair name (the header wraps on narrow screens).
        const r = pairBtn.getBoundingClientRect();
        const top = Math.round(r.bottom + 4);
        marketsPop.style.top = `${top}px`;
        marketsPop.style.setProperty('--pop-top', `${top + 10}px`);
        marketsPop.style.left = window.innerWidth > 1000 ? `${Math.max(10, Math.round(r.left))}px` : '';
        renderList();
        listEl.querySelector('.mk-row.active')?.scrollIntoView({ block: 'nearest' });
        // Focus the search on desktop; on touch screens that would pop up the keyboard.
        if (window.matchMedia('(pointer: fine)').matches) $<HTMLInputElement>('#search').focus();
    }
}
pairBtn.addEventListener('click', () => setMarketsOpen(marketsPop.hidden));
document.addEventListener('pointerdown', (e) => {
    if (marketsPop.hidden) return;
    const t = e.target as Node;
    if (!marketsPop.contains(t) && !pairBtn.contains(t)) setMarketsOpen(false);
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !marketsPop.hidden) setMarketsOpen(false);
});

// ── options ──────────────────────────────────────────────────────────────────────────

const options = new OptionsPanel(delta, $('#options-btn'), $('#options-pop'), (sym) => void selectOption(sym));
$('#contract').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-price-type]');
    if (!b) return;
    const base = contractSymbol(active);
    void selectOption(b.dataset.priceType === 'mark' ? `${base}-MARK` : base);
});

const prevPx = new Map<string, number>();
function updateRow(sym: string): void {
    const row = rowEls.get(sym);
    const t = store.get(sym);
    const m = store.bySymbol.get(sym);
    if (!row || !m) return;
    const px = row.children[2] as HTMLElement;
    const chg = row.children[3] as HTMLElement;
    const vol = row.children[4] as HTMLElement;
    if (!t) {
        px.textContent = '–';
        return;
    }
    px.textContent = formatPrice(t.last, m.tickSize ?? 0.01);
    const before = prevPx.get(sym);
    if (before != null && before !== t.last) {
        px.classList.remove('flash-up', 'flash-down');
        void px.offsetWidth; // restart the animation
        px.classList.add(t.last > before ? 'flash-up' : 'flash-down');
    }
    prevPx.set(sym, t.last);
    chg.textContent = `${t.change >= 0 ? '+' : ''}${t.change.toFixed(2)}%`;
    chg.className = `chg ${t.change >= 0 ? 'up' : 'down'}`;
    vol.textContent = compactUsd(t.turnoverUsd, 1).slice(1);
}

function matches(m: DeltaMarket, q: string): boolean {
    if (filter === 'fav' && !favorites.has(m.symbol)) return false;
    if ((filter === 'perp' || filter === 'spot') && m.kind !== filter) return false;
    if (!q) return true;
    return m.symbol.includes(q) || (m.baseAsset ?? '').includes(q) || (m.description ?? '').toUpperCase().includes(q);
}

function sortValue(m: DeltaMarket): number | string {
    const t: Ticker | undefined = store.get(m.symbol);
    if (sortKey === 'symbol') return m.symbol;
    if (!t) return -Infinity;
    return sortKey === 'last' ? t.last : sortKey === 'change' ? t.change : t.turnoverUsd;
}

function renderList(): void {
    const q = $<HTMLInputElement>('#search').value.trim().toUpperCase();
    const shown = store.markets.filter((m) => matches(m, q));
    shown.sort((a, b) => {
        const va = sortValue(a);
        const vb = sortValue(b);
        const c = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number);
        return sortDesc ? -c : c;
    });
    // While searching, pairs whose symbol or base asset starts with the query come first.
    if (q) {
        const rank = (m: DeltaMarket) => (m.symbol.startsWith(q) || (m.baseAsset ?? '').toUpperCase() === q ? 0 : m.symbol.includes(q) ? 1 : 2);
        shown.sort((a, b) => rank(a) - rank(b));
    }
    listEl.replaceChildren(...shown.map((m) => rowEls.get(m.symbol)!));
    if (!shown.length) listEl.innerHTML = `<div class="empty">${filter === 'fav' ? 'Star a pair to add it here.' : 'No pairs match.'}</div>`;
    const perps = store.markets.filter((m) => m.kind === 'perp').length;
    $('#markets-count').textContent = `${shown.length} shown · ${perps} perpetuals, ${store.markets.length - perps} spot on Delta Exchange India`;
}

$('#search').addEventListener('input', renderList);
$('#search').addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') return setMarketsOpen(false);
    if (e.key === 'Enter') {
        const first = listEl.querySelector<HTMLElement>('.mk-row');
        if (first) {
            select(first.dataset.sym!);
            setMarketsOpen(false);
        }
    }
});
$('#market-tabs').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-filter]');
    if (!b) return;
    filter = b.dataset.filter as typeof filter;
    for (const x of $('#market-tabs').children) x.classList.toggle('on', x === b);
    renderList();
});
$('#markets-head').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-sort]');
    if (!b) return;
    const key = b.dataset.sort as typeof sortKey;
    sortDesc = key === sortKey ? !sortDesc : key !== 'symbol';
    sortKey = key;
    for (const x of $('#markets-head').children) {
        x.classList.toggle('on', x === b);
        x.classList.toggle('desc', x === b && sortDesc);
    }
    renderList();
});
// Re-sort now and then so movers rise without the list jumping on every tick.
setInterval(() => {
    if (!marketsPop.hidden && sortKey !== 'symbol' && document.activeElement !== $('#search') && !listEl.matches(':hover')) renderList();
}, 15_000);

// ── live updates ─────────────────────────────────────────────────────────────────────

let accountQueued = false;
function onTickers(changed: Set<string>): void {
    for (const sym of changed) {
        updateRow(sym);
        const p = store.price(sym);
        if (p != null) broker.onPrice(sym, p);
    }
    if (changed.has(contractSymbol(active))) {
        renderHeader();
        renderTicket();
    }
}

broker.onChange = () => {
    lines?.invalidate();
    if (accountQueued) return;
    accountQueued = true;
    requestAnimationFrame(() => {
        accountQueued = false;
        renderAccount();
    });
};

// ── order ticket ─────────────────────────────────────────────────────────────────────

const ticket = { side: 'buy' as Side, type: 'market' as 'market' | OrderType, leverage: 10 };
const priceIn = $<HTMLInputElement>('#t-price');
const qtyIn = $<HTMLInputElement>('#t-qty');
const levIn = $<HTMLInputElement>('#t-lev');
const levRange = $<HTMLInputElement>('#t-lev-range');
const tpIn = $<HTMLInputElement>('#t-tp');
const slIn = $<HTMLInputElement>('#t-sl');

// Keep chart keyboard shortcuts out of the form fields.
$('#ticket').addEventListener('keydown', (e) => e.stopPropagation());

function setLeverage(v: number): void {
    const max = Number(levIn.max) || 1;
    ticket.leverage = Math.max(1, Math.min(max, Math.round(v) || 1));
    levIn.value = levRange.value = String(ticket.leverage);
    renderTicket();
}
levIn.addEventListener('change', () => setLeverage(Number(levIn.value)));
levRange.addEventListener('input', () => setLeverage(Number(levRange.value)));

function setSide(side: Side): void {
    ticket.side = side;
    for (const b of document.querySelectorAll<HTMLElement>('[data-side]')) b.classList.toggle('on', b.dataset.side === side);
    renderTicket();
}
function setType(type: typeof ticket.type): void {
    ticket.type = type;
    for (const b of $('#type-tabs').children) b.classList.toggle('on', (b as HTMLElement).dataset.type === type);
    $('#price-field').hidden = type === 'market';
    if (type !== 'market' && !priceIn.value) {
        const last = store.price(active);
        if (last != null) priceIn.value = String(broker.roundPrice(last));
    }
    renderTicket();
}
for (const b of document.querySelectorAll<HTMLElement>('[data-side]')) b.addEventListener('click', () => setSide(b.dataset.side as Side));
$('#type-tabs').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-type]');
    if (b) setType(b.dataset.type as typeof ticket.type);
});
for (const el of [priceIn, qtyIn, tpIn, slIn]) el.addEventListener('input', renderTicket);

function renderTicket(): void {
    const m = store.bySymbol.get(active);
    const inst = instrument(active);
    if (!m || !inst || m.kind === 'option') return;
    const last = store.price(active) ?? NaN;
    const price = ticket.type === 'market' ? last : Number(priceIn.value) || last;
    const qty = Number(qtyIn.value) || 0;
    const notional = price * qty * inst.contractValue;
    const margin = notional / ticket.leverage;
    const fee = notional * inst.fee;
    const cur = inst.currency;
    $('#t-qty-hint').textContent =
        m.kind === 'perp' && qty > 0 ? `= ${(qty * inst.contractValue).toLocaleString('en-US', { maximumFractionDigits: 8 })} ${m.baseAsset ?? ''}` : '';
    const rows: [string, string][] = [
        ['Available', formatMoney(broker.available(cur), cur)],
        ['Order value', Number.isFinite(notional) ? formatMoney(notional, cur) : '–'],
        ['Margin required', Number.isFinite(margin) ? formatMoney(margin, cur) : '–'],
        [`Fee (${(inst.fee * 100).toFixed(3)}%)`, Number.isFinite(fee) ? formatMoney(fee, cur) : '–'],
    ];
    if (ticket.leverage > 1 || ticket.side === 'sell') {
        const liq = price * (1 - (ticket.side === 'buy' ? 1 : -1) / ticket.leverage);
        rows.push(['Est. liquidation', Number.isFinite(liq) && liq > 0 ? formatPrice(liq, inst.tickSize) : '–']);
    }
    $('#t-est').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
    const btn = $('#t-submit');
    const verb = ticket.side === 'buy' ? 'Buy / Long' : 'Sell / Short';
    btn.textContent = `${verb} ${m.symbol}${ticket.type === 'market' ? '' : ` ${ticket.type}`}`;
    btn.className = `submit ${ticket.side}`;
}

$('#ticket').addEventListener('submit', (e) => {
    e.preventDefault();
    const qty = Number(qtyIn.value);
    const tp = Number(tpIn.value) > 0 ? broker.roundPrice(Number(tpIn.value)) : null;
    const sl = Number(slIn.value) > 0 ? broker.roundPrice(Number(slIn.value)) : null;
    const ref = ticket.type === 'market' ? store.price(active) ?? 0 : Number(priceIn.value);
    const d = ticket.side === 'buy' ? 1 : -1;
    if (tp != null && (tp - ref) * d <= 0) return void toast('Take profit must be on the profit side of the entry price', 'bad');
    if (sl != null && (sl - ref) * d >= 0) return void toast('Stop loss must be on the loss side of the entry price', 'bad');
    const ok =
        ticket.type === 'market'
            ? broker.market(active, ticket.side, qty, ticket.leverage, tp, sl)
            : broker.place(active, ticket.side, ticket.type, qty, Number(priceIn.value), ticket.leverage, tp, sl);
    if (ok) {
        tpIn.value = '';
        slIn.value = '';
        renderTicket();
    }
});

// ── side + bottom tabs ───────────────────────────────────────────────────────────────

function wireTabs(tabsSel: string, paneSel: string): void {
    $(tabsSel).addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('button[data-pane]');
        if (!b) return;
        for (const x of $(tabsSel).children) x.classList.toggle('on', x === b);
        for (const p of document.querySelectorAll<HTMLElement>(paneSel)) p.hidden = p.dataset.pane !== b.dataset.pane;
    });
}
wireTabs('#bottom-tabs', '.bottom-pane');

// ── account tables ───────────────────────────────────────────────────────────────────

function renderAccount(): void {
    const used = new Set<string>(['USD']);
    for (const p of broker.positions) used.add(broker.currencyOf(p.symbol));
    for (const o of broker.orders) used.add(broker.currencyOf(o.symbol));
    if (store.bySymbol.get(active)) used.add(broker.currencyOf(active));
    $('#account').innerHTML = [...used]
        .map((c) => {
            const eq = broker.equity(c);
            return `<div><span>${c} equity</span> <b>${esc(formatMoney(eq, c))}</b> · <span>available</span> <b>${esc(formatMoney(broker.available(c), c))}</b></div>`;
        })
        .join('');

    const positions = broker.positions;
    $('#n-pos').textContent = positions.length ? String(positions.length) : '';
    $('#positions').innerHTML = positions.length
        ? `<table class="grid"><thead><tr><th>Market</th><th>Side</th><th>Size</th><th>Entry</th><th>Last</th><th>Liq. price</th><th>Margin</th><th>Unrealized P&amp;L</th><th>TP / SL</th><th></th></tr></thead><tbody>${positions
              .map((p) => {
                  const inst = instrument(p.symbol);
                  const tick = inst?.tickSize ?? 0.01;
                  const cur = broker.currencyOf(p.symbol);
                  const pnl = broker.unrealized(p);
                  const margin = broker.margin(p);
                  const roe = margin ? (pnl / margin) * 100 : 0;
                  const liq = broker.liquidationPrice(p);
                  const last = store.price(p.symbol);
                  return `<tr><td class="sym" data-sym="${esc(p.symbol)}">${esc(p.symbol)}</td>
                    <td><span class="tag ${p.side}">${p.side === 'buy' ? 'LONG' : 'SHORT'} ${p.leverage}x</span></td>
                    <td>${p.qty}</td><td>${formatPrice(p.entry, tick)}</td><td>${last != null ? formatPrice(last, tick) : '–'}</td>
                    <td>${liq != null && liq > 0 ? formatPrice(liq, tick) : '–'}</td><td>${esc(formatMoney(margin, cur))}</td>
                    <td class="${pnl >= 0 ? 'up' : 'down'}">${esc(signedMoney(pnl, cur))} (${roe >= 0 ? '+' : ''}${roe.toFixed(2)}%)</td>
                    <td>${p.tp != null ? formatPrice(p.tp, tick) : '–'} / ${p.sl != null ? formatPrice(p.sl, tick) : '–'}</td>
                    <td><button type="button" data-close="${esc(p.symbol)}">Close</button></td></tr>`;
              })
              .join('')}</tbody></table>`
        : `<div class="empty">No open positions. Place a paper order from the ticket on the right.</div>`;

    const orders = broker.orders;
    $('#n-ord').textContent = orders.length ? String(orders.length) : '';
    $('#orders').innerHTML = orders.length
        ? `<table class="grid"><thead><tr><th>Market</th><th>Type</th><th>Side</th><th>Qty</th><th>Price</th><th>Leverage</th><th>TP / SL</th><th>Placed</th><th></th></tr></thead><tbody>${orders
              .map((o) => {
                  const tick = instrument(o.symbol)?.tickSize ?? 0.01;
                  return `<tr><td class="sym" data-sym="${esc(o.symbol)}">${esc(o.symbol)}</td><td>${o.type.toUpperCase()}</td>
                    <td><span class="tag ${o.side}">${o.side.toUpperCase()}</span></td><td>${o.qty}</td><td>${formatPrice(o.price, tick)}</td><td>${o.leverage}x</td>
                    <td>${o.tp != null ? formatPrice(o.tp, tick) : '–'} / ${o.sl != null ? formatPrice(o.sl, tick) : '–'}</td>
                    <td>${new Date(o.createdAt).toLocaleString([], { hour12: false })}</td>
                    <td><button type="button" data-cancel="${esc(o.id)}">Cancel</button></td></tr>`;
              })
              .join('')}</tbody></table>`
        : `<div class="empty">No open orders.</div>`;

    const fills = broker.fills;
    $('#fills').innerHTML = fills.length
        ? `<table class="grid"><thead><tr><th>Time</th><th>Market</th><th>Side</th><th>Qty</th><th>Price</th><th>Fee</th><th>Realized P&amp;L</th><th>Source</th></tr></thead><tbody>${fills
              .slice(0, 200)
              .map((f) => {
                  const tick = instrument(f.symbol)?.tickSize ?? 0.01;
                  return `<tr><td>${new Date(f.time).toLocaleString([], { hour12: false })}</td><td class="sym" data-sym="${esc(f.symbol)}">${esc(f.symbol)}</td>
                    <td><span class="tag ${f.side}">${f.side.toUpperCase()}</span></td><td>${f.qty}</td><td>${formatPrice(f.price, tick)}</td>
                    <td>${esc(formatMoney(f.fee, f.currency))}</td><td class="${f.pnl > 0 ? 'up' : f.pnl < 0 ? 'down' : ''}">${f.pnl ? esc(signedMoney(f.pnl, f.currency)) : '–'}</td><td>${esc(f.source)}</td></tr>`;
              })
              .join('')}</tbody></table>`
        : `<div class="empty">No trades yet.</div>`;
}

$('.bottom').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const sym = t.closest<HTMLElement>('td.sym')?.dataset.sym;
    if (sym) return select(sym);
    const close = t.closest<HTMLElement>('[data-close]')?.dataset.close;
    if (close) return broker.closePosition(close);
    const cancel = t.closest<HTMLElement>('[data-cancel]')?.dataset.cancel;
    if (cancel) return broker.cancel(cancel);
});
$('#reset').addEventListener('click', () => {
    broker.reset();
    toast('Paper account reset to $10,000 and ₹10,00,000', 'info');
});

void boot();
