/**
 * One shared WebSocket to Delta Exchange India's public feed. Channels are reference
 * counted, so the watchlist, chart, order book and trades panel can each subscribe to
 * what they need over a single connection. Reconnects with backoff and resubscribes.
 *
 * Browsers don't apply CORS to WebSockets, so this connects straight to Delta rather
 * than through the ChartBE proxy. If the socket never opens, `connected` stays false and
 * callers fall back to REST polling through the proxy.
 */

type Json = Record<string, unknown>;
type Handler = (msg: Json) => void;

const DEFAULT_URLS = ['wss://socket.india.delta.exchange', 'wss://public-socket.india.delta.exchange'];

export class DeltaSocket {
    private ws: WebSocket | null = null;
    private urlIndex = 0;
    private retry = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;
    /** `channel|symbol` → handlers. */
    private subs = new Map<string, Set<Handler>>();
    private statusListeners = new Set<(on: boolean) => void>();
    connected = false;
    /** Time of the last message, for staleness checks. */
    lastMessageAt = 0;

    constructor(private readonly urls: string[] = DEFAULT_URLS) {}

    onStatus(fn: (on: boolean) => void): () => void {
        this.statusListeners.add(fn);
        fn(this.connected);
        return () => this.statusListeners.delete(fn);
    }

    /** Subscribe to `channel` for `symbol`; `handler` gets each message for that pair. */
    subscribe(channel: string, symbol: string, handler: Handler): () => void {
        const key = `${channel}|${symbol}`;
        let set = this.subs.get(key);
        if (!set) {
            set = new Set();
            this.subs.set(key, set);
            this.send('subscribe', [{ name: channel, symbols: [symbol] }]);
        }
        set.add(handler);
        this.ensure();
        return () => {
            const s = this.subs.get(key);
            if (!s) return;
            s.delete(handler);
            if (s.size === 0) {
                this.subs.delete(key);
                this.send('unsubscribe', [{ name: channel, symbols: [symbol] }]);
            }
        };
    }

    /** One handler for many symbols of a channel, sent as a single subscribe frame. */
    subscribeMany(channel: string, symbols: string[], handler: Handler): () => void {
        const fresh: string[] = [];
        for (const sym of symbols) {
            const key = `${channel}|${sym}`;
            let set = this.subs.get(key);
            if (!set) {
                set = new Set();
                this.subs.set(key, set);
                fresh.push(sym);
            }
            set.add(handler);
        }
        if (fresh.length) this.send('subscribe', [{ name: channel, symbols: fresh }]);
        this.ensure();
        return () => {
            const gone: string[] = [];
            for (const sym of symbols) {
                const key = `${channel}|${sym}`;
                const s = this.subs.get(key);
                if (!s) continue;
                s.delete(handler);
                if (s.size === 0) {
                    this.subs.delete(key);
                    gone.push(sym);
                }
            }
            if (gone.length) this.send('unsubscribe', [{ name: channel, symbols: gone }]);
        };
    }

    private ensure(): void {
        if (this.ws || this.timer || typeof WebSocket === 'undefined') return;
        const url = this.urls[this.urlIndex % this.urls.length]!;
        let ws: WebSocket;
        try {
            ws = new WebSocket(url);
        } catch {
            this.scheduleReconnect();
            return;
        }
        this.ws = ws;
        ws.onopen = () => {
            this.retry = 0;
            this.setConnected(true);
            // Group every symbol per channel into one subscribe frame.
            const byChannel = new Map<string, string[]>();
            for (const key of this.subs.keys()) {
                const [ch, sym] = key.split('|') as [string, string];
                (byChannel.get(ch) ?? byChannel.set(ch, []).get(ch)!).push(sym);
            }
            if (byChannel.size) this.send('subscribe', [...byChannel].map(([name, symbols]) => ({ name, symbols })));
        };
        ws.onmessage = (ev) => {
            this.lastMessageAt = Date.now();
            let msg: Json;
            try {
                msg = JSON.parse(String(ev.data));
            } catch {
                return;
            }
            const type = String(msg.type ?? '');
            const symbol = String(msg.symbol ?? msg.sy ?? '');
            // Snapshots arrive as e.g. `all_trades_snapshot`; route them to the base channel.
            const channel = type.endsWith('_snapshot') ? type.slice(0, -'_snapshot'.length) : type;
            const set = this.subs.get(`${channel}|${symbol}`);
            if (set) for (const h of set) h(msg);
        };
        ws.onclose = () => {
            if (this.ws !== ws) return;
            this.ws = null;
            if (!this.connected) this.urlIndex++; // never opened: try the next host
            this.setConnected(false);
            if (this.subs.size) this.scheduleReconnect();
        };
        ws.onerror = () => ws.close();
    }

    private scheduleReconnect(): void {
        if (this.timer) return;
        const delay = Math.min(30_000, 1000 * 2 ** this.retry++);
        this.timer = setTimeout(() => {
            this.timer = null;
            this.ensure();
        }, delay);
    }

    private send(type: 'subscribe' | 'unsubscribe', channels: { name: string; symbols: string[] }[]): void {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type, payload: { channels } }));
    }

    private setConnected(on: boolean): void {
        if (this.connected === on) return;
        this.connected = on;
        for (const fn of this.statusListeners) fn(on);
    }
}

export const deltaSocket = new DeltaSocket();
