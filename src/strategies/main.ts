/** The Strategies page: opens the right view for the address and keeps the menu in step. */
import './styles.css';
import { byId, firstVisit, loadAll, select } from './store';
import { conditionsPage } from './ui/conditions';
import { dashboard } from './ui/dashboard';
import { dataPage } from './ui/datasets';
import { $, $$, esc } from './ui/dom';
import { titleOf } from './core/describe';

let close: (() => void) | null = null;
let listScroll = 0;
let where = '';
let turn = 0;
/** The chart is by far the largest part of the page, so it loads when a strategy is opened. */
const loadBacktest = (): Promise<typeof import('./ui/backtest')> => import('./ui/backtest');

function open(): void {
    // Addresses look like #/STR001, #/STR001/v_abc or, traded the other way round, #/STR001/anti and
    // #/anti for the whole list: plain letters, nothing to decode.
    const [page = '', extra] = location.hash.replace(/^#\/?/, '').split('/');
    turn++;
    if (where === '') listScroll = window.scrollY;
    close?.();
    close = null;
    // A fresh element each time, so nothing listens on behalf of a view that has gone.
    const view = document.createElement('main');
    view.id = 'view';
    $('#view').replaceWith(view);
    where = page;
    for (const a of $$('#nav a')) {
        const on = a.dataset.nav === page || (a.dataset.nav === '' && (page === 'anti' || byId.has(page)));
        if (on) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
    }
    let title = 'Strategies';
    if (byId.has(page)) {
        title = `${page} ${titleOf(byId.get(page)!, extra === 'anti')}`;
        view.innerHTML = '<p class="empty">Opening the strategy</p>';
        const mine = turn;
        loadBacktest().then(
            ({ backtestPage }) => {
                if (mine === turn) close = backtestPage(view, page, extra ?? null);
            },
            () => {
                if (mine !== turn) return;
                view.innerHTML = '<div class="empty"><p>This page could not be loaded. Check your connection.</p><p><button type="button" class="btn">Try again</button></p></div>';
                $('button', view).addEventListener('click', () => location.reload());
            },
        );
    } else if (page === 'conditions') {
        title = 'Market conditions';
        close = conditionsPage(view, extra === 'anti');
    } else if (page === 'data') {
        title = 'Data';
        close = dataPage(view);
    } else {
        where = '';
        close = dashboard(view, page === 'anti');
    }
    document.title = `${title} · Trading Portal`;
    window.scrollTo(0, where === '' ? listScroll : 0);
}

async function start(): Promise<void> {
    try {
        await loadAll();
    } catch (e) {
        console.warn('[strategies] saved data could not be read', e);
    }
    // Coming from the portal for the first time, start with the market that was open there.
    const symbol = new URLSearchParams(location.search).get('symbol');
    if (symbol && /^[\w.-]{2,30}$/.test(symbol) && firstVisit) await select({ kind: 'delta', symbol });
    window.addEventListener('hashchange', open);
    open();
    // Fetch the backtest page in the background, so the first strategy opens at once.
    window.setTimeout(() => void loadBacktest().catch(() => {}), 1500);
}

start().catch((e: unknown) => {
    $('#view').innerHTML = `<p class="empty">The page could not start: ${esc(e instanceof Error ? e.message : String(e))}. Reload to try again.</p>`;
});
