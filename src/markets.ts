import { contractSymbol, hasExpired, type DeltaMarket, type DeltaProvider } from './deltaProvider';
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
    /** Options only: implied volatility (0.5 = 50%), greeks and the underlying's spot price. */
    iv?: number;
    delta?: number;
    gamma?: number;
    theta?: number;
    vega?: number;
    spot?: number;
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
    const greeks = (t.greeks as Json | undefined) ?? {};
    const isOption = /_options$/.test(String(t.contract_type ?? '')) || prev?.iv != null;
    // An option can go days without a trade: its mark price stands in until there is one.
    const last = isOption ? opt(t.close) || prev?.last || opt(t.mark_price) : opt(t.close) ?? prev?.last;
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
        ...(isOption && {
            iv: opt(quotes.mark_iv) ?? opt(t.mark_vol) ?? prev?.iv,
            delta: opt(greeks.delta) ?? prev?.delta,
            gamma: opt(greeks.gamma) ?? prev?.gamma,
            theta: opt(greeks.theta) ?? prev?.theta,
            vega: opt(greeks.vega) ?? prev?.vega,
            spot: opt(t.spot_price) ?? opt(greeks.spot) ?? prev?.spot,
        }),
        updatedAt: Date.now(),
    };
}

/**
 * Every tradable Delta Exchange India market with live tickers. Tickers load once over
 * REST, then stream from the `v2/ticker` WebSocket channel; while the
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

    private stopOption: (() => void) | null = null;
    private option: { symbol: string; lastWs: number } | null = null;

    /**
     * Look up an option contract so it can be selected, and stream its ticker while it is
     * live. One contract streams at a time; a contract's `-MARK` chart shares its ticker.
     */
    async loadOption(symbol: string): Promise<DeltaMarket> {
        const m = await this.provider.option(symbol);
        this.bySymbol.set(symbol, m);
        const base = contractSymbol(symbol);
        if (this.option?.symbol === base) return m;
        this.unloadOption();
        if (hasExpired(m)) return m;
        this.bySymbol.set(base, await this.provider.option(base));
        const mine = { symbol: base, lastWs: 0 };
        this.option = mine;
        const stopWs = deltaSocket.subscribe('v2/ticker', base, (msg) => {
            mine.lastWs = Date.now();
            this.apply(msg);
        });
        const poll = async () => {
            if (this.option !== mine) return;
            if (Date.now() - mine.lastWs > 10_000 && document.visibilityState === 'visible') {
                const body = (await this.provider.get(`/v2/tickers/${encodeURIComponent(base)}`).catch(() => null)) as Json | null;
                if (body?.result && this.option === mine) this.apply(body.result as Json);
            }
            if (this.option === mine) setTimeout(() => void poll(), 5000);
        };
        this.stopOption = stopWs;
        void poll();
        return m;
    }

    /** Stop streaming the selected option, when another market is chosen. */
    unloadOption(): void {
        this.stopOption?.();
        this.stopOption = null;
        this.option = null;
    }

    onChange(fn: (changed: Set<string>) => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }

    get(symbol: string): Ticker | undefined {
        return this.tickers.get(contractSymbol(symbol));
    }

    /** Best known price: last trade, else mark. */
    price(symbol: string): number | undefined {
        return this.get(symbol)?.last;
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
