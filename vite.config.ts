import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const VELA = resolve(__dirname, 'vendor/vela/src');
const VELA_UI = resolve(__dirname, 'vendor/vela/packages/vela-ui/src');
const PINETS = resolve(__dirname, 'vendor/pinets/src');
const VELA_PINETS = resolve(__dirname, 'vendor/vela-pinets/src');

/** `@luxalgo/vela` subpath → its entry in the vendored source (mirrors the package's exports map). */
const VELA_ENTRIES: Record<string, string> = {
    '': 'index.ts',
    plugin: 'plugin.ts',
    ui: 'ui/index.ts',
    widget: 'widget/index.ts',
    workspace: 'workspace/index.ts',
    'providers/binance': 'data/providers/binance/index.ts',
    'providers/hyperliquid': 'data/providers/hyperliquid/index.ts',
    'providers/coinbase': 'data/providers/coinbase/index.ts',
};

// PineTS modules that need Node's fs; replaced with stubs in the browser (as upstream's own browser build does).
const PINETS_NODE_STUBS: Record<string, string> = {
    'Mock/MockProvider.class': 'export class MockProvider { async getMarketData() { return []; } }',
    'File/FileImportResolver.class':
        "export class FileImportResolver { configure() {} async resolve() { throw new Error('FileImportResolver is only available in Node.js'); } }",
};

function resolveTs(base: string): string | null {
    for (const f of [base, `${base}.ts`, `${base}/index.ts`]) if (existsSync(f) && !f.endsWith('/')) return f;
    return null;
}

/** Point every vendored package import at the source under vendor/, so edits there apply directly. */
function vendoredSource(): Plugin {
    return {
        name: 'vendored-source',
        enforce: 'pre',
        resolveId(id) {
            for (const key of Object.keys(PINETS_NODE_STUBS)) if (id.includes(key)) return `\0stub:${key}`;

            let m = /^@luxalgo\/vela(?:\/(.+))?$/.exec(id);
            if (m) {
                const entry = VELA_ENTRIES[m[1] ?? ''];
                if (entry) return resolve(VELA, entry);
            }
            if (id === '@luxalgo/vela-ui') return resolve(VELA_UI, 'index.ts');
            m = /^@luxalgo\/vela-ui\/([a-z0-9-]+)$/.exec(id);
            if (m) {
                for (const dir of ['components', 'lib']) {
                    const f = resolve(VELA_UI, dir, `${m[1]}.ts`);
                    if (existsSync(f)) return f;
                }
            }
            if (id === '@luxalgo/vela-pinets') return resolve(VELA_PINETS, 'pinets/PineEngine.ts');
            if (id === 'pinets') return resolve(PINETS, 'index.ts');
            m = /^@pinets\/(.+)$/.exec(id);
            if (m) return resolveTs(resolve(PINETS, m[1] === 'index' ? 'index' : m[1]));
            return null;
        },
        load(id) {
            if (id.startsWith('\0stub:')) return PINETS_NODE_STUBS[id.slice('\0stub:'.length)] ?? null;
            return null;
        },
    };
}

export default defineConfig({
    // Relative base so the build works from a GitHub Pages project path (/VelaChart/).
    base: './',
    plugins: [vendoredSource()],
    build: {
        chunkSizeWarningLimit: 4000,
        rollupOptions: {
            // The trading portal, the Pine Script backtester at /backtest/ and the 100 strategies at /strategies/.
            input: {
                main: resolve(__dirname, 'index.html'),
                backtest: resolve(__dirname, 'backtest/index.html'),
                strategies: resolve(__dirname, 'strategies/index.html'),
            },
        },
    },
});
