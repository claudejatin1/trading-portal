import { deltaSocket } from './deltaSocket';
import type { DeltaProvider } from './deltaProvider';
import { formatPrice } from './broker';

type Json = Record<string, unknown>;

interface Trade {
    price: number;
    size: number;
    side: 'buy' | 'sell';
    time: number;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
const MAX_TRADES = 40;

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
 * Recent trades of the selected market: Delta's `all_trades` WebSocket channel, with a
 * REST poll while the socket is quiet. Clicking a trade hands its price to the ticket.
 */
export class RecentTrades {
    private symbol = '';
    private tick = 0.01;
    private stop: (() => void) | null = null;
    private trades: Trade[] = [];
    private lastWs = 0;
    private pollTimer: ReturnType<typeof setTimeout> | null = null;
    private queued = false;
    private ended = false;
    onPickPrice: (price: number) => void = () => {};

    constructor(
        private readonly provider: DeltaProvider,
        private readonly el: HTMLElement,
    ) {
        el.addEventListener('click', (e) => {
            const row = (e.target as HTMLElement).closest<HTMLElement>('[data-price]');
            if (row) this.onPickPrice(Number(row.dataset.price));
        });
    }

    /** `ended`: the contract has expired, so there is no feed to wait for. */
    setMarket(symbol: string, tick: number, ended = false): void {
        if (symbol === this.symbol) return;
        this.ended = ended;
        this.stop?.();
        this.symbol = symbol;
        this.tick = tick;
        this.trades = [];
        this.lastWs = 0;
        this.render();
        if (this.pollTimer) clearTimeout(this.pollTimer);
        this.stop = null;
        if (ended) return;
        this.stop = deltaSocket.subscribe('all_trades', symbol, (m) => {
            this.lastWs = Date.now();
            const snapshot = Array.isArray(m.trades);
            const parsed = (snapshot ? (m.trades as Json[]) : [m]).map(parseTrade).filter((t): t is Trade => !!t);
            this.trades = (snapshot ? parsed : [...parsed, ...this.trades]).slice(0, MAX_TRADES);
            this.queue();
        });
        this.pollTimer = setTimeout(() => this.poll(symbol), 2500);
    }

    private async poll(symbol: string): Promise<void> {
        if (symbol !== this.symbol) return;
        if (Date.now() - this.lastWs > 6000) {
            try {
                const body = (await this.provider.get(`/v2/trades/${symbol}`)) as Json;
                const r = (body?.result as Json | undefined)?.trades ?? body?.result;
                if (Array.isArray(r) && symbol === this.symbol) {
                    this.trades = (r as Json[]).map(parseTrade).filter((t): t is Trade => !!t).slice(0, MAX_TRADES);
                    this.queue();
                }
            } catch {
                /* the socket is the main path */
            }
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
        this.el.innerHTML = this.trades.length
            ? `<div class="tr-head"><span>Price</span><span>Size</span><span>Time</span></div>` +
              this.trades
                  .map(
                      (t) =>
                          `<div class="tr-row ${t.side}" data-price="${t.price}"><span>${fmt(t.price)}</span><span>${size(t.size)}</span><span>${new Date(t.time).toLocaleTimeString([], { hour12: false })}</span></div>`,
                  )
                  .join('')
            : `<div class="empty">${this.ended ? 'This contract has expired. Its price history is on the chart.' : 'Waiting for trades…'}</div>`;
    }
}
