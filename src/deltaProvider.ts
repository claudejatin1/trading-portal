import type { BarRange, DataProvider, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import { deltaSocket } from './deltaSocket';

/** One bar in Vela's neutral shape (open time in epoch ms). */
interface Bar {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
}

type Json = Record<string, unknown>;

/** A Delta Exchange India market (perpetual, spot or option contract) from `/v2/products`. */
export interface DeltaMarket {
    symbol: string;
    kind: 'perp' | 'spot' | 'option';
    description?: string;
    baseAsset?: string;
    quoteAsset?: string;
    tickSize?: number;
    /** Base units per contract (perps); 1 for spot. */
    contractValue: number;
    /** Max leverage allowed, from `initial_margin` (%). */
    maxLeverage?: number;
    takerFee?: number;
    /** Set on option contracts only. */
    option?: OptionTerms;
}

export interface OptionTerms {
    type: 'call' | 'put';
    strike: number;
    /** Listing and settlement times, epoch ms. */
    launch: number;
    expiry: number;
    /** What the contract paid out per unit of the underlying; null until it has settled. */
    settled: number | null;
}

/**
 * `C-BTC-51800-251226`: call or put, underlying, strike, expiry as DDMMYY. The portal adds
 * `-MARK` for a chart of Delta's mark price instead of traded prices.
 */
const OPTION_RE = /^([CP])-([A-Z0-9]+)-(\d+(?:\.\d+)?)-(\d{2})(\d{2})(\d{2})(-MARK)?$/;
export const isOptionSymbol = (symbol: string): boolean => OPTION_RE.test(symbol);
export const isMarkSymbol = (symbol: string): boolean => isOptionSymbol(symbol) && symbol.endsWith('-MARK');
/** The symbol Delta knows: without the portal's `-MARK` ending. */
export const contractSymbol = (symbol: string): string => (isMarkSymbol(symbol) ? symbol.slice(0, -'-MARK'.length) : symbol);
/**
 * The symbol to give the chart. Option contracts are not in the provider's symbol list, which
 * the chart checks bare symbols against, so they name the provider outright.
 */
export const chartSymbol = (symbol: string): string => (isOptionSymbol(symbol) ? `delta:${symbol}` : symbol);
/** Expiry day of an option symbol as `YYYY-MM-DD`. */
export function expiryDay(symbol: string): string {
    const m = OPTION_RE.exec(symbol);
    return m ? `20${m[6]}-${m[5]}-${m[4]}` : '';
}
export const hasExpired = (m: DeltaMarket): boolean => !!m.option && (m.option.settled != null || m.option.expiry <= Date.now());

const TRADABLE_TYPES: Record<string, DeltaMarket['kind']> = { perpetual_futures: 'perp', spot: 'spot' };

/** Vela canonical timeframe → Delta `resolution`. */
const TF_TO_RES: Record<string, string> = {
    '1': '1m',
    '3': '3m',
    '5': '5m',
    '15': '15m',
    '30': '30m',
    '60': '1h',
    '120': '2h',
    '240': '4h',
    '360': '6h',
    D: '1d',
    '1D': '1d',
    W: '1w',
    '1W': '1w',
};
const SUPPORTED_TIMEFRAMES = ['1', '3', '5', '15', '30', '60', '120', '240', '360', 'D', 'W'];
const RES_SEC: Record<string, number> = {
    '1m': 60,
    '3m': 180,
    '5m': 300,
    '15m': 900,
    '30m': 1800,
    '1h': 3600,
    '2h': 7200,
    '4h': 14400,
    '6h': 21600,
    '1d': 86400,
    '1w': 604800,
};

/** Delta returns at most 2000 candles per request. */
const PAGE_LIMIT = 2000;
const DEFAULT_BARS = 1000;
const MAX_PAGES = 20;

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));

export function parseProducts(body: unknown): DeltaMarket[] {
    const list = (body as Json)?.result;
    if (!Array.isArray(list)) return [];
    const out: DeltaMarket[] = [];
    for (const raw of list) {
        const p = raw as Json;
        const kind = p ? TRADABLE_TYPES[String(p.contract_type)] : undefined;
        if (!kind || (p.state && p.state !== 'live')) continue;
        if (p.trading_status && p.trading_status !== 'operational') continue;
        const symbol = String(p.symbol ?? '');
        if (!symbol) continue;
        const im = num(p.initial_margin);
        out.push({
            symbol,
            kind,
            contractValue: kind === 'spot' ? 1 : num(p.contract_value) || 1,
            maxLeverage: kind === 'spot' ? 1 : im > 0 ? Math.round(100 / im) : undefined,
            takerFee: p.taker_commission_rate != null ? num(p.taker_commission_rate) : undefined,
            description: p.description != null ? String(p.description) : undefined,
            baseAsset: (p.underlying_asset as Json | undefined)?.symbol as string | undefined,
            quoteAsset: (p.quoting_asset as Json | undefined)?.symbol as string | undefined,
            tickSize: p.tick_size != null ? num(p.tick_size) : undefined,
        });
    }
    return out;
}

/** An option contract from `/v2/products`, live or expired. */
export function parseOption(raw: unknown): DeltaMarket | null {
    const p = raw as Json | null;
    const symbol = String(p?.symbol ?? '');
    if (!p || !isOptionSymbol(symbol)) return null;
    const strike = num(p.strike_price);
    const expiry = Date.parse(String(p.settlement_time));
    if (!Number.isFinite(strike) || !Number.isFinite(expiry)) return null;
    const im = num(p.initial_margin);
    const launch = Date.parse(String(p.launch_time));
    return {
        symbol,
        kind: 'option',
        contractValue: num(p.contract_value) || 1,
        maxLeverage: im > 0 ? Math.round(100 / im) : undefined,
        takerFee: p.taker_commission_rate != null ? num(p.taker_commission_rate) : undefined,
        baseAsset: (p.underlying_asset as Json | undefined)?.symbol as string | undefined,
        quoteAsset: (p.quoting_asset as Json | undefined)?.symbol as string | undefined,
        tickSize: p.tick_size != null ? num(p.tick_size) : undefined,
        option: {
            type: symbol.startsWith('C') ? 'call' : 'put',
            strike,
            launch: Number.isFinite(launch) ? launch : 0,
            expiry,
            settled: p.state === 'expired' && p.settlement_price != null ? num(p.settlement_price) : null,
        },
    };
}

export function parseCandles(body: unknown): Bar[] {
    const list = (body as Json)?.result;
    if (!Array.isArray(list)) return [];
    const bars: Bar[] = [];
    for (const raw of list) {
        const k = raw as Json;
        const bar = {
            time: num(k.time) * 1000,
            open: num(k.open),
            high: num(k.high),
            low: num(k.low),
            close: num(k.close),
            volume: num(k.volume ?? 0),
        };
        if (!Number.isFinite(bar.time) || !Number.isFinite(bar.close)) continue;
        if (!Number.isFinite(bar.volume)) bar.volume = 0;
        bars.push(bar);
    }
    return bars;
}

function dedupeSorted(bars: Bar[]): Bar[] {
    const byTime = new Map<number, Bar>();
    for (const b of bars) byTime.set(b.time, b);
    return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * Vela data provider for Delta Exchange India perpetuals, spot pairs and options:
 * - markets from `GET {base}/v2/products?contract_types=perpetual_futures`
 * - candles from `GET {base}/v2/history/candles?resolution&symbol&start&end` (seconds)
 *
 * Bases: Delta's API host, then the ChartBE proxy's `/delta` prefix as a backup.
 */
export class DeltaProvider implements DataProvider {
    private marketsPromise: Promise<DeltaMarket[]> | null = null;

    private readonly bases: string[];
    /** Index of the base that answered last; tried first next time. */
    private preferred = 0;

    /** `baseUrls` in order of preference, e.g. Delta's own API, then the ChartBE proxy as a backup. */
    constructor(baseUrls: string | string[]) {
        this.bases = (Array.isArray(baseUrls) ? baseUrls : [baseUrls]).map((b) => b.replace(/\/$/, ''));
    }

    info(): ProviderInfo {
        return {
            name: 'delta',
            displayName: 'Delta Exchange India',
            requiresApiKey: false,
            supportedTimeframes: SUPPORTED_TIMEFRAMES,
            capabilities: { enumerate: true, stream: true, symbolInfo: true },
        };
    }

    /** Fetch (once) and cache the perpetual market list. Rejects if the API is unreachable. */
    markets(): Promise<DeltaMarket[]> {
        if (!this.marketsPromise) {
            this.marketsPromise = this.get('/v2/products?contract_types=perpetual_futures,spot')
                .then((body) => {
                    const markets = parseProducts(body);
                    if (!markets.length) throw new Error('products returned no perpetual markets');
                    return markets;
                })
                .catch((e) => {
                    this.marketsPromise = null;
                    throw e;
                });
        }
        return this.marketsPromise;
    }

    private readonly options = new Map<string, Promise<DeltaMarket>>();

    /** One option contract, live or expired. Rejects if Delta doesn't know it. */
    option(symbol: string): Promise<DeltaMarket> {
        const base = contractSymbol(symbol);
        let p = this.options.get(base);
        if (!p) {
            p = this.get(`/v2/products/${encodeURIComponent(base)}`).then((body) => {
                const m = parseOption((body as Json)?.result);
                if (!m) throw new Error(`${base} is not an option contract on Delta Exchange India`);
                return m;
            });
            this.options.set(base, p);
            p.catch(() => this.options.delete(base));
        }
        return isMarkSymbol(symbol) ? p.then((m) => ({ ...m, symbol })) : p;
    }

    /** Every contract on `underlying` that expired on `day` (`YYYY-MM-DD`). */
    async expiredOptions(underlying: string, day: string): Promise<DeltaMarket[]> {
        const q = new URLSearchParams({
            contract_types: 'call_options,put_options',
            states: 'expired',
            page_size: '1000',
            underlying_asset_symbols: underlying,
            expiry: day,
        });
        const list = ((await this.get(`/v2/products?${q}`)) as Json)?.result;
        const out = (Array.isArray(list) ? list : []).map(parseOption).filter((m): m is DeltaMarket => !!m);
        for (const m of out) this.options.set(m.symbol, Promise.resolve(m));
        return out;
    }

    async listSymbols(): Promise<SymbolDescriptor[]> {
        try {
            return (await this.markets()).map((m) => ({
                ticker: m.symbol,
                description: describe(m),
                type: 'crypto',
            }));
        } catch (e) {
            console.warn(`[delta] could not load the market list: ${errText(e)}`);
            return [];
        }
    }

    async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
        const symbol = ticker.toUpperCase();
        const m = isOptionSymbol(symbol)
            ? await this.option(symbol).catch(() => undefined)
            : (await this.markets().catch(() => [] as DeltaMarket[])).find((x) => x.symbol === symbol);
        return {
            ticker: symbol,
            description: m ? describe(m) : undefined,
            type: 'crypto',
            timezone: 'Etc/UTC',
            session: '24x7',
            currency: m?.quoteAsset,
            ...(m?.tickSize ? { mintick: m.tickSize } : {}),
        } as SymbolInfo;
    }

    async getBars(ticker: string, timeframe: string, range: BarRange): Promise<Bar[]> {
        const resolution = TF_TO_RES[timeframe] ?? TF_TO_RES[timeframe.toUpperCase()];
        if (!resolution) {
            console.warn(`[delta] timeframe "${timeframe}" is not supported`);
            return [];
        }
        const symbol = ticker.toUpperCase();
        const step = RES_SEC[resolution]!;
        let end = Math.floor((range.to ?? Date.now()) / 1000);
        let fromSec = range.from != null ? Math.floor(range.from / 1000) : null;
        // An option only has candles between its listing and its expiry.
        const opt = isOptionSymbol(symbol) ? (await this.option(symbol).catch(() => undefined))?.option : undefined;
        if (opt) {
            end = Math.min(end, Math.floor(opt.expiry / 1000));
            fromSec = Math.max(fromSec ?? 0, Math.floor(opt.launch / 1000));
            if (end < fromSec - step) return [];
        }
        const wanted = range.limit ?? (fromSec != null ? Math.ceil((end - fromSec) / step) + 1 : DEFAULT_BARS);
        const out: Bar[] = [];

        try {
            // Page backwards from `end` until we have enough bars or reach `from`.
            for (let page = 0; page < MAX_PAGES; page++) {
                const count = Math.min(PAGE_LIMIT, Math.max(1, wanted - out.length));
                let start = end - count * step;
                if (fromSec != null) start = Math.max(start, fromSec - step);
                const q = new URLSearchParams({ resolution, symbol: isMarkSymbol(symbol) ? `MARK:${contractSymbol(symbol)}` : symbol, start: String(start), end: String(end) });
                const bars = parseCandles(await this.get(`/v2/history/candles?${q}`));
                if (!bars.length) break;
                out.push(...bars);
                if (out.length >= wanted || (fromSec != null && start <= fromSec)) break;
                end = start - 1;
            }
        } catch (e) {
            console.warn(`[delta] failed to fetch ${symbol} ${resolution}: ${errText(e)}`);
        }

        let bars = dedupeSorted(out);
        if (range.from != null) bars = bars.filter((b) => b.time >= range.from! - step * 1000);
        if (range.limit != null && bars.length > range.limit) bars = bars.slice(-range.limit);
        return bars;
    }

    /**
     * Live bars: Delta's `candlestick_<res>` WebSocket channel, with a REST poll of the
     * last two candles whenever the socket has been quiet (not connected, or blocked).
     */
    subscribe(ticker: string, timeframe: string, onBar: (bar: Bar) => void): () => void {
        const resolution = TF_TO_RES[timeframe] ?? TF_TO_RES[timeframe.toUpperCase()];
        if (!resolution) return () => {};
        const symbol = ticker.toUpperCase();
        if (isOptionSymbol(symbol)) return this.subscribeOption(symbol, timeframe, onBar);
        return this.stream(symbol, timeframe, resolution, onBar);
    }

    /** An expired contract never changes, so only a live one gets a feed. */
    private subscribeOption(symbol: string, timeframe: string, onBar: (bar: Bar) => void): () => void {
        const resolution = TF_TO_RES[timeframe] ?? TF_TO_RES[timeframe.toUpperCase()]!;
        let stop: (() => void) | null = null;
        let stopped = false;
        this.option(symbol)
            .then((m) => {
                if (!stopped && !hasExpired(m)) stop = this.stream(symbol, timeframe, resolution, onBar);
            })
            .catch(() => {});
        return () => {
            stopped = true;
            stop?.();
        };
    }

    private stream(symbol: string, timeframe: string, resolution: string, onBar: (bar: Bar) => void): () => void {
        let lastWs = 0;
        const stopWs = deltaSocket.subscribe(`candlestick_${resolution}`, isMarkSymbol(symbol) ? `MARK:${contractSymbol(symbol)}` : symbol, (m) => {
            const start = num(m.candle_start_time ?? m.start_time ?? m.time);
            if (!Number.isFinite(start)) return;
            // candle_start_time is in microseconds.
            const time = start > 1e14 ? Math.floor(start / 1000) : start > 1e11 ? start : start * 1000;
            const bar = { time, open: num(m.open), high: num(m.high), low: num(m.low), close: num(m.close), volume: num(m.volume ?? 0) || 0 };
            if (!Number.isFinite(bar.close)) return;
            lastWs = Date.now();
            onBar(bar);
        });
        let stopped = false;
        const step = RES_SEC[resolution]! * 1000;
        const poll = async () => {
            if (stopped) return;
            if (Date.now() - lastWs > 8000) {
                const bars = await this.getBars(symbol, timeframe, { from: Date.now() - 2 * step, limit: 2 }).catch(() => []);
                if (!stopped) for (const b of bars) onBar(b);
            }
            if (!stopped) timer = setTimeout(poll, 4000);
        };
        let timer: ReturnType<typeof setTimeout> = setTimeout(poll, 3000);
        return () => {
            stopped = true;
            clearTimeout(timer);
            stopWs();
        };
    }

    /** GET `path` from the preferred base; on a network error or 5xx, try the others in turn. */
    async get(path: string): Promise<unknown> {
        let lastErr: unknown;
        for (let i = 0; i < this.bases.length; i++) {
            const idx = (this.preferred + i) % this.bases.length;
            try {
                const res = await fetch(this.bases[idx] + path, { headers: { accept: 'application/json' } });
                if (res.status >= 500 || (res.status === 404 && i < this.bases.length - 1)) throw new Error(`HTTP ${res.status} on ${path}`);
                if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} on ${path}`), { final: true });
                this.preferred = idx;
                return await res.json();
            } catch (e) {
                lastErr = e;
                if ((e as { final?: boolean }).final) break;
            }
        }
        throw lastErr;
    }
}

export function describe(m: DeltaMarket): string {
    if (m.option) {
        const day = new Date(m.option.expiry).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
        const kind = m.option.type === 'call' ? 'Call' : 'Put';
        return `${m.baseAsset ?? ''} ${m.option.strike.toLocaleString('en-US')} ${kind}, ${day}${isMarkSymbol(m.symbol) ? ' (mark price)' : ''}`;
    }
    const pair = m.baseAsset && m.quoteAsset ? `${m.baseAsset} / ${m.quoteAsset}` : m.symbol;
    return `${pair} ${m.kind === 'spot' ? 'Spot' : 'Perpetual'}`;
}

function errText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
