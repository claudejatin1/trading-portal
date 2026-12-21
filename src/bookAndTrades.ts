import { deltaSocket } from './deltaSocket';
import type { DeltaProvider } from './deltaProvider';
import { formatPrice } from './broker';

type Json = Record<string, unknown>;

interface Level {
    price: number;
    size: number;
}

interface Trade {
    price: number;
    size: number;
    side: 'buy' | 'sell';
    time: number;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
/** Levels per side fetched; SHOWN fit the panel without scrolling. */
const DEPTH = 14;
const SHOWN = 9;

function levels(list: unknown): Level[] {
    if (!Array.isArray(list)) return [];
    const out: Level[] = [];
    for (const raw of list) {
        const l = raw as Json;
        const price = num(l.limit_price ?? l.price);
        const size = num(l.size);
        if (Number.isFinite(price) && Number.isFinite(size)) out.push({ price, size });
    }
    return out;
}

/** Microseconds, milliseconds or seconds → ms. */
function toMs(t: unknown): number {
    const n = num(t);
    if (!Number.isFinite(n)) return Date.now();
    return n > 1e14 ? Math.floor(n / 1000) : n > 1e11 ? n : n * 1000;
}

function parseTrade(raw: Json): Trade | null {
    const price = num(raw.price);
    const size = num(raw.size);
    if (!Number.isFinite(price) || !Number.isFinite(size)) return null;
    // WS: buyer_role 'taker' ⇒ buyer was the aggressor. REST: `side` of the taker.
    const side = raw.side ? (String(raw.side) === 'sell' ? 'sell' : 'buy') : raw.buyer_role === 'maker' ? 'sell' : 'buy';
    return { price, size, side, time: toMs(raw.timestamp ?? raw.time) };
}

/**
 * Order book and recent trades panels for the selected market. Streams Delta's
 * `l2_orderbook` and `all_trades` channels; while the socket is quiet it polls REST
 * over REST instead.
 */
export class BookAndTrades {
    private symbol = '';
    private tick = 0.01;
    private stop: Array<() => void> = [];
    private bids: Level[] = [];
    private asks: Level[] = [];
    private trades: Trade[] = [];
    private lastBookWs = 0;
    private lastTradeWs = 0;
    private pollTimer: ReturnType<typeof setTimeout> | null = null;
    private queued = false;
    /** Clicking a level hands its price to the order ticket. */
    onPickPrice: (price: number) => void = () => {};

    constructor(
        private readonly provider: DeltaProvider,
        private readonly bookEl: HTMLElement,
        private readonly tradesEl: HTMLElement,
    ) {
        bookEl.addEventListener('click', (e) => {
            const row = (e.target as HTMLElement).closest<HTMLElement>('[data-price]');
            if (row) this.onPickPrice(Number(row.dataset.price));
        });
    }

    setMarket(symbol: string, tick: number): void {
        if (symbol === this.symbol) return;
        for (const s of this.stop) s();
        this.stop = [];
        this.symbol = symbol;
        this.tick = tick;
        this.bids = [];
        this.asks = [];
        this.trades = [];
        this.lastBookWs = this.lastTradeWs = 0;
        this.render();
        this.stop.push(
            deltaSocket.subscribe('l2_orderbook', symbol, (m) => {
                this.lastBookWs = Date.now();
                this.bids = levels(m.buy);
                this.asks = levels(m.sell);
                this.queue();
            }),
            deltaSocket.subscribe('all_trades', symbol, (m) => {
                this.lastTradeWs = Date.now();
                const list = Array.isArray(m.trades) ? (m.trades as Json[]) : [m];
                const parsed = list.map(parseTrade).filter((t): t is Trade => !!t);
                this.trades = (Array.isArray(m.trades) ? parsed : [...parsed, ...this.trades]).slice(0, 40);
                this.queue();
            }),
        );
        if (this.pollTimer) clearTimeout(this.pollTimer);
        this.pollTimer = setTimeout(() => this.poll(symbol), 2500);
    }

    private async poll(symbol: string): Promise<void> {
        if (symbol !== this.symbol) return;
        const now = Date.now();
        try {
            if (now - this.lastBookWs > 6000) {
                const body = (await this.provider.get(`/v2/l2orderbook/${symbol}?depth=${DEPTH}`)) as Json;
                const r = body?.result as Json | undefined;
                if (r && symbol === this.symbol) {
                    this.bids = levels(r.buy);
                    this.asks = levels(r.sell);
                }
            }
            if (now - this.lastTradeWs > 6000) {
                const body = (await this.provider.get(`/v2/trades/${symbol}`)) as Json;
                const r = (body?.result as Json | undefined)?.trades ?? body?.result;
                if (Array.isArray(r) && symbol === this.symbol) this.trades = (r as Json[]).map(parseTrade).filter((t): t is Trade => !!t).slice(0, 40);
            }
            this.queue();
        } catch {
            /* proxy may not serve these routes; the socket is the main path */
        }
        if (symbol === this.symbol) this.pollTimer = setTimeout(() => this.poll(symbol), 3000);
    }

    private queue(): void {
        if (this.queued) return;
        this.queued = true;
        requestAnimationFrame(() => {
            this.queued = false;
            this.render();
        });
    }

    private render(): void {
        const fmt = (p: number) => formatPrice(p, this.tick);
        const size = (s: number) => s.toLocaleString('en-US', { maximumFractionDigits: 4 });
        const asks = [...this.asks].sort((a, b) => a.price - b.price).slice(0, SHOWN).reverse();
        const bids = [...this.bids].sort((a, b) => b.price - a.price).slice(0, SHOWN);
        const max = Math.max(1, ...asks.map((l) => l.size), ...bids.map((l) => l.size));
        const row = (l: Level, side: 'ask' | 'bid') =>
            `<div class="ob-row ${side}" data-price="${l.price}"><i style="width:${((l.size / max) * 100).toFixed(1)}%"></i><span>${fmt(l.price)}</span><span>${size(l.size)}</span></div>`;
        const spread = asks.length && bids.length ? asks[asks.length - 1]!.price - bids[0]!.price : NaN;
        const mid = asks.length && bids.length ? (asks[asks.length - 1]!.price + bids[0]!.price) / 2 : NaN;
        this.bookEl.innerHTML =
            asks.length || bids.length
                ? `<div class="ob-head"><span>Price</span><span>Size</span></div>
                   <div class="ob-side asks">${asks.map((l) => row(l, 'ask')).join('')}</div>
                   <div class="ob-spread">${Number.isFinite(mid) ? fmt(mid) : '–'} <small>spread ${Number.isFinite(spread) ? fmt(spread) : '–'} (${Number.isFinite(spread) && mid ? ((spread / mid) * 100).toFixed(3) : '–'}%)</small></div>
                   <div class="ob-side bids">${bids.map((l) => row(l, 'bid')).join('')}</div>`
                : `<div class="empty">Waiting for order book…</div>`;
        this.tradesEl.innerHTML = this.trades.length
            ? `<div class="ob-head"><span>Price</span><span>Size</span><span>Time</span></div>` +
              this.trades
                  .map(
                      (t) =>
                          `<div class="tr-row ${t.side}"><span>${fmt(t.price)}</span><span>${size(t.size)}</span><span>${new Date(t.time).toLocaleTimeString([], { hour12: false })}</span></div>`,
                  )
                  .join('')
            : `<div class="empty">Waiting for trades…</div>`;
    }
}
