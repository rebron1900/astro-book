/**
 * 移动端底部导航的四件事：
 *
 * 1. 当前项：标签栏用 `transition:persist` 跨页保留（不再每次换页重建），所以服务端渲染的
 *    高亮在换页后不会刷新，这里按当前地址重算一次；
 * 2. 液态玻璃滑块：滑块是整格包住当前项的胶囊，换页/切换时从左滑到右，并在途中拉长一点；
 * 3. 乐观响应：手指按下去的那一刻先把激活态和滑块移过去，等导航真的完成再按地址校正，
 *    不让「点了没反应」的空窗出现；导航失败/取消时靠 page-load 与兜底计时器复位；
 * 4. 空闲预取：首屏空闲时把其余常驻入口取进缓存（省流量 / 2G 跳过），「更多」展开时
 *    再取浮层里的入口，`touchstart` 补一次同地址兜底。
 */
import { resolveTabIndex } from '../tabbar';
import { onPageLoad } from './mount';
import { bindAnimIcons, playAnimIcon } from './anim-icons';
import { currentConnection, pickPrefetchTargets, prefetchDocument, shouldPrefetch } from './tabbar-prefetch';

const GLIDE_DURATION = 300;

/** 乐观状态的最长存活时间：导航失败、被取消、或者压根没发出去时按当前地址复位。 */
const OPTIMISTIC_RESET_MS = 6000;

/** 空闲预取的兜底延迟（没有 requestIdleCallback 的浏览器）。 */
const IDLE_FALLBACK_MS = 1500;
const IDLE_TIMEOUT_MS = 2500;

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 用户明确省流量（Save-Data / 减少数据用量）时不预取。 */
const reducedData = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-data: reduce)').matches;

const tabItems = (nav: HTMLElement): HTMLElement[] => [...nav.querySelectorAll<HTMLElement>('.bk-tab')];

/** 某个地址该点亮第几格；-1 = 不属于任何一格（文章页等）。 */
const indexForPath = (items: HTMLElement[], pathname: string): number =>
    resolveTabIndex(
        pathname,
        items.map((item) => ({ nav: item.dataset.nav, moreNav: item.dataset.moreNav }))
    );

/**
 * 把激活态、`--bk-index`、图标动效、滑块拉伸一次性落定。
 * `animate` 为真是「真的换了格子」才动；首次渲染、地址没变都不该抖。
 */
const paint = (nav: HTMLElement, items: HTMLElement[], index: number, animate: boolean): void => {
    items.forEach((item, i) => {
        const active = i === index;
        item.classList.toggle('is-active', active);
        if (active) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    });

    const previous = Number.parseInt(nav.dataset.bkIndex ?? '', 10);
    nav.dataset.bkIndex = String(index);
    nav.classList.toggle('is-idle', index < 0);
    nav.style.setProperty('--bk-index', String(Math.max(index, 0)));

    // 只有真的换了格子才动滑块；首次渲染（服务端已经把位置写对）不跑动画
    if (!animate || index < 0) return;
    if (!Number.isFinite(previous) || previous < 0 || previous === index) return;

    // 优先级：激活态（is-active / --bk-index）先落定，图标的播放只是叠加的装饰，
    // 不参与布局也不等待它；点的那一格如果已经在播，playAnimIcon 会直接忽略，不会抖两下。
    playAnimIcon(items[index]);

    const fill = nav.querySelector<HTMLElement>('.bk-glide-fill');
    if (!fill || reducedMotion() || typeof fill.animate !== 'function') return;

    // 往右走从左边拉长、往左走从右边拉长，才是「液体被拖过去」的方向感
    fill.style.transformOrigin = index > previous ? 'left center' : 'right center';
    fill.animate(
        [{ transform: 'scaleX(1)' }, { transform: 'scaleX(1.18)', offset: 0.3 }, { transform: 'scaleX(0.98)', offset: 0.72 }, { transform: 'scaleX(1)' }],
        { duration: GLIDE_DURATION, easing: 'cubic-bezier(0.34, 1.22, 0.34, 1)' }
    );
};

let optimisticTimer: number | null = null;

const clearOptimisticTimer = (): void => {
    if (optimisticTimer === null) return;
    window.clearTimeout(optimisticTimer);
    optimisticTimer = null;
};

/** 按当前地址重算并落定激活态（幂等），同时结束乐观状态。 */
const syncActive = (): void => {
    clearOptimisticTimer();
    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
    if (!nav) return;

    const items = tabItems(nav);
    if (items.length === 0) return;

    paint(nav, items, indexForPath(items, window.location.pathname), true);
};

/**
 * 乐观位移：点击 / 导航开始的那一刻先把滑块和目标格点亮。
 * 真正的地址校正交给下一次 `astro:page-load`；导航没走成时由兜底计时器复位。
 */
const optimisticTo = (pathname: string, nav: HTMLElement, items: HTMLElement[]): void => {
    if (items.length === 0) return;
    paint(nav, items, indexForPath(items, pathname), true);

    clearOptimisticTimer();
    optimisticTimer = window.setTimeout(() => {
        optimisticTimer = null;
        // 导航失败、被取消、或者根本没发出去：按地址把状态拉回来
        syncActive();
    }, OPTIMISTIC_RESET_MS);
};

/** 底栏与「更多」浮层里的站内链接；不拦截，只借这次点击提前点亮。 */
const navLinkOf = (target: EventTarget | null): HTMLAnchorElement | null => {
    const element = target instanceof Element ? target : null;
    const link = element?.closest<HTMLAnchorElement>('a[href]') ?? null;
    if (!link) return null;
    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
    const sheet = document.getElementById('bk-more-sheet');
    if (!nav || (!nav.contains(link) && !sheet?.contains(link))) return null;
    if (link.target && link.target !== '_self') return null;
    if (link.hasAttribute('download')) return null;
    return link;
};

/** 站内地址才算数（外链点了也不会走 ClientRouter）。 */
const sameOriginPath = (link: HTMLAnchorElement): string | null => {
    try {
        const url = new URL(link.href, window.location.href);
        return url.origin === window.location.origin ? url.pathname : null;
    } catch {
        return null;
    }
};

const prefetchPath = (path: string): void => {
    if (!shouldPrefetch(currentConnection()) || reducedData()) return;
    prefetchDocument(path);
};

/** 常驻入口的空闲预取；返回取消函数，换页时把还没跑的任务撤掉。 */
const scheduleTabPrefetch = (): (() => void) => {
    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
    if (!nav) return () => {};

    const urls = [...nav.querySelectorAll<HTMLElement>('.bk-tab[data-nav]')].map((item) => item.dataset.nav);

    const run = () => {
        // 换页后旧 nav 可能已经不在文档里；桌面端底栏 display:none 时也不预取
        if (!nav.isConnected || nav.getClientRects().length === 0) return;
        if (!shouldPrefetch(currentConnection()) || reducedData()) return;
        for (const path of pickPrefetchTargets(window.location.pathname, urls)) prefetchDocument(path);
    };

    let idleId: number | null = null;
    let timer: number | null = null;
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof idle === 'function') idleId = idle(run, { timeout: IDLE_TIMEOUT_MS });
    else timer = window.setTimeout(run, IDLE_FALLBACK_MS);

    return () => {
        if (idleId !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
        if (timer !== null) window.clearTimeout(timer);
    };
};

/** 「更多」浮层里的入口：展开的那一刻再取，收起时不占带宽。 */
const prefetchMoreLinks = (sheet: HTMLElement): void => {
    for (const link of sheet.querySelectorAll<HTMLAnchorElement>('.bk-more-list a[href]')) {
        const path = sameOriginPath(link);
        if (path) prefetchPath(path);
    }
};

/** 「更多」浮层的开合：Esc、点遮罩、点条目、滚动锁、焦点归还。 */
const bindMoreSheet = (): (() => void) => {
    const root = document.documentElement;
    const sheet = document.getElementById('bk-more-sheet');
    const openBtn = document.querySelector<HTMLButtonElement>('[data-bk-more-open]');
    if (!sheet || !openBtn) return () => {};

    const setOpen = (open: boolean) => {
        root.classList.toggle('bk-more-open', open);
        openBtn.setAttribute('aria-expanded', String(open));
        sheet.setAttribute('aria-hidden', String(!open));
    };

    const close = () => {
        if (!root.classList.contains('bk-more-open')) return;
        setOpen(false);
        // 焦点回到「更多」按钮本身：手机上的点击不一定把焦点给它，回 lastFocus 会落空
        openBtn.focus({ preventScroll: true });
    };

    const open = () => {
        setOpen(true);
        prefetchMoreLinks(sheet);
        // 焦点落到面板第一项，键盘和读屏才跟得上；等一帧让面板先变成可见
        requestAnimationFrame(() => {
            sheet.querySelector<HTMLElement>('.bk-more-list a')?.focus({ preventScroll: true });
        });
    };

    const onClick = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (target.closest('[data-bk-more-open]')) {
            event.preventDefault();
            if (root.classList.contains('bk-more-open')) close();
            else open();
            return;
        }
        // 点遮罩，或点了面板里的链接（页面已经要走人了）都收起
        if (root.classList.contains('bk-more-open') && (target.closest('[data-bk-more-close]') || target.closest('.bk-more-list a'))) {
            setOpen(false);
        }
    };

    const onKeydown = (event: KeyboardEvent) => {
        if (!root.classList.contains('bk-more-open')) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
            return;
        }
        // Tab 只在面板里转，别跑到背后的正文上
        if (event.key !== 'Tab') return;
        const focusables = [...sheet.querySelectorAll<HTMLElement>('a[href], button')].filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };

    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeydown);

    // 换页后一律从关闭态开始（标签栏与面板都是 persist 的，DOM 上的类不会自己清）
    setOpen(false);

    return () => {
        document.removeEventListener('click', onClick);
        document.removeEventListener('keydown', onKeydown);
        root.classList.remove('bk-more-open');
    };
};

/** 文档级、只绑一次的导航感知（点击 + ClientRouter 导航开始）。 */
let navigationBound = false;

const bindNavigation = (): void => {
    if (navigationBound) return;
    navigationBound = true;

    // 捕获阶段：在 ClientRouter 接管之前先把滑块移过去，空窗越短越好
    document.addEventListener(
        'click',
        (event) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const link = navLinkOf(event.target);
            if (!link) return;
            const path = sameOriginPath(link);
            if (!path) return;
            const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
            if (!nav) return;
            optimisticTo(path, nav, tabItems(nav));
        },
        true
    );

    // 键盘回车、浏览器前进后退、站内程序化跳转都走这里
    document.addEventListener('astro:before-preparation', (rawEvent) => {
        const to = (rawEvent as Event & { to?: string | URL }).to;
        if (!to) return;
        const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
        if (!nav) return;
        let path: string;
        try {
            path = new URL(String(to), window.location.href).pathname;
        } catch {
            return;
        }
        optimisticTo(path, nav, tabItems(nav));
    });

    // 触屏兜底：手指按下去就取，不等 click（部分机型 click 会晚 100ms+）
    document.addEventListener(
        'touchstart',
        (event) => {
            const link = navLinkOf(event.target);
            if (!link) return;
            const path = sameOriginPath(link);
            if (path) prefetchPath(path);
        },
        { capture: true, passive: true }
    );
};

/** TabBar.astro 的脚本在 ClientRouter 每次导航后可能重跑，但监听只该绑一次。 */
let barBound = false;

export function bindTabBar(): void {
    if (barBound) return;
    barBound = true;
    bindNavigation();
    onPageLoad(() => {
        syncActive();
        bindAnimIcons();
        const cancelPrefetch = scheduleTabPrefetch();
        const cleanupSheet = bindMoreSheet();
        return () => {
            cancelPrefetch();
            cleanupSheet();
        };
    });
}
