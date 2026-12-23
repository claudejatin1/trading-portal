/** Choosing the market to test on. */
import { DEPTH, type Depth } from '../data/delta';
import { dataEpoch, deltaMarkets, marketName, select, setDepth, state } from '../store';
import { EXCHANGES } from '../core/markets';
import { $, dialog, esc, icon } from './dom';

const span = (days: number): string => (days >= 365 ? `${Number((days / 365).toFixed(1))} year${days >= 700 ? 's' : ''}` : `${days} days`);

/** Resolves true when the market or the length of its history changed. */
export async function pickMarket(): Promise<boolean> {
    const before = dataEpoch();
    const files = [...new Map(state.series.filter((s) => s.source === 'csv').map((s) => [s.key, s])).values()];
    const body = `
        <label class="search">${icon('search')}<input id="pk-q" type="search" placeholder="Search Delta markets" autocomplete="off" spellcheck="false"></label>
        <div class="pk-list" id="pk-list"><p class="quiet">Loading markets</p></div>
        <h3>Your files</h3>
        <div class="pk-list short">${
            files.length
                ? files.map((s) => `<button type="button" class="pk" data-kind="csv" data-sym="${esc(s.key)}"><b>${esc(s.symbol)}</b><span>${s.bars.tf}-minute candles, ${esc(EXCHANGES[s.ex].short)}</span></button>`).join('')
                : '<p class="quiet">None yet. For NSE or MCX, upload a price file on the Data page.</p>'
        }</div>
        <h3>No connection?</h3>
        <button type="button" class="pk" data-kind="sample" data-sym="SAMPLE"><b>Sample data</b><span>Made-up prices, only for trying the page</span></button>
        <label class="f"><span>History to download from Delta</span><select id="pk-depth">${(Object.keys(DEPTH) as Depth[]).map((d) => `<option value="${d}"${d === state.depth ? ' selected' : ''}>${DEPTH[d].label}: ${span(DEPTH[d][1])} of 1m, ${span(DEPTH[d][5])} of 5m, ${span(DEPTH[d][60])} of 1h</option>`).join('')}</select></label>`;
    const picked = await dialog('Choose a market', body, (d, close) => {
        const list = $('#pk-list', d);
        const q = $<HTMLInputElement>('#pk-q', d);
        const draw = (): void => {
            const text = q.value.trim().toUpperCase();
            const hits = state.deltaMarkets.filter((m) => !text || m.symbol.includes(text) || (m.description ?? '').toUpperCase().includes(text)).slice(0, 60);
            list.innerHTML = hits.length ? hits.map((m) => `<button type="button" class="pk${state.sel.kind === 'delta' && state.sel.symbol === m.symbol ? ' on' : ''}" data-kind="delta" data-sym="${esc(m.symbol)}"><b>${esc(m.symbol)}</b><span>${esc(marketName(m))}</span></button>`).join('') : `<p class="quiet">No market matches “${esc(q.value)}”.</p>`;
        };
        deltaMarkets().then(draw, (e: Error) => (list.innerHTML = `<p class="quiet">${esc(e.message)}</p>`));
        q.addEventListener('input', draw);
        $('#pk-depth', d).addEventListener('change', (e) => setDepth((e.target as HTMLSelectElement).value as Depth));
        d.addEventListener('click', (e) => {
            const b = (e.target as Element).closest<HTMLElement>('[data-kind]');
            if (b) close(JSON.stringify({ kind: b.dataset.kind, symbol: b.dataset.sym }));
        });
    });
    if (picked) await select(JSON.parse(picked) as Parameters<typeof select>[0]);
    return dataEpoch() !== before;
}
