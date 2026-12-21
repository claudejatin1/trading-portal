import type { DeltaMarket, DeltaProvider } from './deltaProvider';
import { deltaSocket } from './deltaSocket';

type Json = Record<string, unknown>;

/** Live 24h stats of one market. */
export interface Ticker {
    symbol: string;
    last: number;
    open: number;
    high: number;
    low: number;
    /** 24h change in percent. */
    change: number;
    /** 24h turnover in USD (spot INR pairs report USD too). */
    turnoverUsd: number;
    volume: number;
    mark?: number;
    bid?: number;
    ask?: number;
    funding?: number;
    oiUsd?: number;
    updatedAt: number;
}

const num = (v: unknown): number => (v == null || v === '' ? NaN : typeof v === 'number' ? v : Number(v));
const opt = (v: unknown): number | undefined => {
    const n = num(v);
    return Number.isFinite(n) ? n : undefined;
};

export function parseTicker(t: Json, prev?: Ticker): Ticker | null {
    const symbol = String(t.symbol ?? '');
    if (!symbol) return null;
    const quotes = (t.quotes as Json | undefined) ?? {};
    const last = opt(t.close) ?? prev?.last;
    if (last == null) return null;
    const open = opt(t.open) ?? prev?.open ?? last;
    return {
        symbol,
        last,
        open,
        high: opt(t.high) ?? prev?.high ?? last,
        low: opt(t.low) ?? prev?.low ?? last,
        change: opt(t.ltp_change_24h) ?? (open ? ((last - open) / open) * 100 : 0),
        turnoverUsd: opt(t.turnover_usd) ?? prev?.turnoverUsd ?? 0,
        volume: opt(t.volume) ?? prev?.volume ?? 0,
        mark: opt(t.mark_price) ?? prev?.mark,
        bid: opt(quotes.best_bid) ?? prev?.bid,
        ask: opt(quotes.best_ask) ?? prev?.ask,
        funding: opt(t.funding_rate) ?? prev?.funding,
        oiUsd: opt(t.oi_value_usd) ?? prev?.oiUsd,
        updatedAt: Date.now(),
    };
}

/**
 * Every tradable Delta Exchange India market with live tickers. Tickers load once over
 * REST (through ChartBE), then stream from the `v2/ticker` WebSocket channel; while the
 * socket is down they are re-polled over REST every few seconds.
 */
export class MarketStore {
    markets: DeltaMarket[] = [];
    readonly bySymbol = new Map<string, DeltaMarket>();
    readonly tickers = new Map<string, Ticker>();
    private listeners = new Set<(changed: Set<string>) => void>();
    private changed = new Set<string>();
    private flushQueued = false;
    private lastWsTick = 0;

    constructor(private readonly provider: DeltaProvider) {}

    async load(): Promise<void> {
        this.markets = await this.provider.markets();
        for (const m of this.markets) this.bySymbol.set(m.symbol, m);
        await this.pollTickers();
        deltaSocket.subscribeMany(
            'v2/ticker',
            this.markets.map((m) => m.symbol),
            (msg) => {
                this.lastWsTick = Date.now();
                this.apply(msg);
            },
        );
        const loop = async () => {
            if (Date.now() - this.lastWsTick > 10_000 && document.visibilityState === 'visible') await this.pollTickers().catch(() => {});
            setTimeout(loop, 5000);
        };
        setTimeout(loop, 5000);
    }

    onChange(fn: (changed: Set<string>) => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    get(symbol: string): Ticker | undefined {
        return this.tickers.get(symbol);
    }

    /** Best known price: last trade, else mark. */
    price(symbol: string): number | undefined {
        return this.tickers.get(symbol)?.last;
    }

    /** Feed a price from the chart's live bar so the ticker never lags the candles. */
    pushPrice(symbol: string, price: number): void {
        const t = this.tickers.get(symbol);
        if (!t || t.last === price) return;
        t.last = price;
        t.high = Math.max(t.high, price);
        t.low = Math.min(t.low, price);
        if (t.open) t.change = ((price - t.open) / t.open) * 100;
        t.updatedAt = Date.now();
        this.mark(symbol);
    }

    private async pollTickers(): Promise<void> {
        const body = (await this.provider.get('/v2/tickers?contract_types=perpetual_futures,spot')) as Json;
        const list = Array.isArray(body?.result) ? (body.result as Json[]) : [];
        for (const t of list) this.apply(t);
    }

    private apply(t: Json): void {
        const sym = String(t.symbol ?? '');
        if (!this.bySymbol.has(sym)) return;
        const next = parseTicker(t, this.tickers.get(sym));
        if (!next) return;
        this.tickers.set(sym, next);
        this.mark(sym);
    }

    private mark(sym: string): void {
        this.changed.add(sym);
        if (this.flushQueued) return;
        this.flushQueued = true;
        requestAnimationFrame(() => {
            this.flushQueued = false;
            const changed = this.changed;
            this.changed = new Set();
            for (const fn of this.listeners) fn(changed);
        });
    }
}
