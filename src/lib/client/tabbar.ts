/**
 * 移动端底部导航的四件事：
 *
 * 1. 单一状态源与立即起滑：标签栏是 `transition:persist` 持久真 DOM，由本模块统一维护
 *    `--bk-index` / `data-bk-index` / `is-active` / `aria-current`；点击或拖动松手立刻把
 *    滑块滑向目标格，不等网络或 `after-swap`，也不再用 `transition:none` 快照强切 hack；
 * 2. 主 Tab 轻切页与滚动记忆：4 个常驻主 Tab 互切时跳过整页 View Transition 快照动画
 *    （底栏不拍快照、真 DOM 连续滑动），并记忆各自 scrollY 在切回时无感恢复；浏览器
 *    前进/后退、`#hash` 锚点与普通文章页进出仍走原生滚动/过渡；
 * 3. 再点当前已激活主 Tab 平滑回顶（已在顶部则拦截无意义重载）；导航失败/取消靠
 *    `page-load` 与兜底计时器按真实地址复位；
 * 4. 空闲预取：首屏空闲时把其余常驻入口取进缓存（省流量 / 2G 跳过），「更多」展开时
 *    再取浮层里的入口，`touchstart` 补一次同地址兜底。
 */
import { resolveTabIndex, TAB_PRIMARY } from '../tabbar';
import { normalizePath } from '../utils/active-url';
import { onPageLoad } from './mount';
import { bindAnimIcons, playAnimIcon } from './anim-icons';
import { bindLenses } from './lens';
import { bindTabWebgl } from './tabbar-webgl';
import { markTabGlideWindow } from './idle';
import { applyTocViewTransitionNames } from './toc-view-transition';
import {
    buildCachedDocument,
    currentConnection,
    getCachedPrimaryHtml,
    pickPrefetchTargets,
    prefetchDocument,
    prefetchPrimaryHtml,
    preloadMissingStylesheets,
    shouldPrefetch
} from './tabbar-prefetch';

/** 乐观状态的最长存活时间：导航失败、被取消、或者压根没发出去时按当前地址复位。 */
const OPTIMISTIC_RESET_MS = 6000;

/** 空闲预取的兜底延迟（没有 requestIdleCallback 的浏览器）。 */
const IDLE_FALLBACK_MS = 1500;
const IDLE_TIMEOUT_MS = 2500;

/** 主 Tab 滚动记忆：仅存 4 个常驻键，sessionStorage 里也只写这 4 个键。 */
const SCROLL_MEMORY_STORAGE_KEY = 'bk-primary-tab-scroll';
const PRIMARY_TAB_KEYS = TAB_PRIMARY.map((url) => normalizePath(url));
const PRIMARY_TAB_KEY_SET = new Set(PRIMARY_TAB_KEYS);
const primaryScrollMemory = new Map<string, number>();

/** 轻切页与滚动恢复的运行态（模块随页面脚本只加载一次，跨 ClientRouter 换页存活）。 */
let pendingNav: {
    targetKey: string;
    search: string;
    navigationType: string;
    hasHash: boolean;
    fromTabBar: boolean;
    lightSwitch: boolean;
} | null = null;
let pendingGlideResume: { fromTx: number; fromIndex: number } | null = null;
let activeGlideAnim: Animation | null = null;
let tabClickFromBar = false;
let tabClickFromBarTimer: number | null = null;

/** 读取 .bk-glide 当前合成位移 tx（px），用于在 after-swap 后接续被 DOM 重挂取消的 CSS 滑动。 */
const currentTranslateX = (el: HTMLElement): number => {
    const transform = getComputedStyle(el).transform;
    if (!transform || transform === 'none') return 0;
    const match2d = /matrix\(([^)]+)\)/.exec(transform);
    if (match2d) {
        const parts = match2d[1].split(',');
        const tx = Number.parseFloat(parts[4] ?? '');
        return Number.isFinite(tx) ? tx : 0;
    }
    const match3d = /matrix3d\(([^)]+)\)/.exec(transform);
    if (match3d) {
        const parts = match3d[1].split(',');
        const tx = Number.parseFloat(parts[12] ?? '');
        return Number.isFinite(tx) ? tx : 0;
    }
    return 0;
};

const cancelGlideAnim = (): void => {
    activeGlideAnim?.cancel();
    activeGlideAnim = null;
};

const animateGlide = (glide: HTMLElement, fromTx: number, targetTx: number, duration: number): void => {
    const anim = glide.animate(
        [{ transform: `translate3d(${fromTx}px, 0, 0)` }, { transform: `translate3d(${targetTx}px, 0, 0)` }],
        { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    activeGlideAnim = anim;
    const clearAnim = () => {
        if (activeGlideAnim === anim) activeGlideAnim = null;
    };
    anim.addEventListener('finish', clearAnim);
    anim.addEventListener('cancel', clearAnim);
};

export const isPrimaryTabPath = (pathname: string): boolean => PRIMARY_TAB_KEYS.includes(normalizePath(pathname));

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 用户明确省流量（Save-Data / 减少数据用量）时不预取。 */
const reducedData = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-data: reduce)').matches;

const tabItems = (nav: HTMLElement): HTMLElement[] => [...nav.querySelectorAll<HTMLElement>('.bk-tab')];

const applyActiveItem = (items: HTMLElement[], index: number): void => {
    items.forEach((item, i) => {
        const active = i === index;
        item.classList.toggle('is-active', active);
        if (active) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    });
};

/** 落定滑块位置：只改 --bk-index，连续位移完全交给 .bk-glide 的 CSS transform 临界阻尼补间。 */
const setSlider = (nav: HTMLElement, index: number): void => {
    nav.style.setProperty('--bk-index', String(Math.max(index, 0)));
};

/** 某个地址该点亮第几格；-1 = 不属于任何一格（文章页等）。 */
const indexForPath = (items: HTMLElement[], pathname: string): number =>
    resolveTabIndex(
        pathname,
        items.map((item) => ({ nav: item.dataset.nav, moreNav: item.dataset.moreNav }))
    );

/**
 * 把激活态、`--bk-index`、图标动效一次性落定。
 * `animate` 为真是「真的换了格子」才动；首次渲染、地址没变都不该抖。
 */
const paint = (nav: HTMLElement, items: HTMLElement[], index: number, animate: boolean): void => {
    applyActiveItem(items, index);

    const previous = Number.parseInt(nav.dataset.bkIndex ?? '', 10);
    const moving = animate && Number.isFinite(previous) && previous >= 0 && previous !== index;
    const glide = moving ? nav.querySelector<HTMLElement>('.bk-glide') : null;
    const hadActiveAnim = Boolean(activeGlideAnim);
    const resumeFromTx = moving && hadActiveAnim && glide ? currentTranslateX(glide) : 0;
    const resumeSlotW = moving && hadActiveAnim && glide ? glide.getBoundingClientRect().width : 0;
    if (moving) cancelGlideAnim();
    setSlider(nav, index);
    nav.dataset.bkIndex = String(index);
    nav.classList.toggle('is-idle', index < 0);

    // 反向连点：上一轮 Web Animation 还在飞时从当前 tx 顺滑续滑到新目标格，避免瞬跳
    if (
        moving &&
        hadActiveAnim &&
        glide &&
        resumeSlotW > 0 &&
        index >= 0 &&
        !reducedMotion() &&
        !nav.classList.contains('is-gl-active') &&
        typeof glide.animate === 'function'
    ) {
        const targetTx = index * resumeSlotW;
        const dist = Math.abs(targetTx - resumeFromTx);
        if (dist > 2) {
            const spanDist = Math.abs(index - previous) * resumeSlotW;
            const duration = Math.round(300 * Math.min(1, Math.max(0.35, spanDist > 0 ? dist / spanDist : 1)));
            animateGlide(glide, resumeFromTx, targetTx, duration);
        }
    }

    // 只有真的换了格子才播图标动效；滑块本体只做单调 transform 补间，不叠加 scaleX 反拉
    if (!moving || index < 0) return;
    playAnimIcon(items[index]);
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

/** 乐观反馈：点击 / 导航开始的那一刻立刻点亮目标格并驱动滑块起滑（不再扣留到 after-swap）。 */
const optimisticTo = (pathname: string, nav: HTMLElement, items: HTMLElement[]): void => {
    if (items.length === 0) return;
    const target = indexForPath(items, pathname);
    paint(nav, items, target, true);

    clearOptimisticTimer();
    optimisticTimer = window.setTimeout(() => {
        optimisticTimer = null;
        // 导航失败、被取消、或者根本没发出去：清轻切页状态与标记，按地址把状态拉回来
        resetLightSwitchAttr();
        pendingNav = null;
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

const prefetchPath = (path: string, isPrimary = false): void => {
    if (!shouldPrefetch(currentConnection()) || reducedData()) return;
    if (isPrimary) void prefetchPrimaryHtml(path, { allowedKeys: PRIMARY_TAB_KEY_SET });
    else prefetchDocument(path);
};

/** 常驻入口的空闲预取；主 Tab 走跨浏览器内存 HTML 缓存（兼容 iOS Safari）。返回取消函数。 */
const scheduleTabPrefetch = (): (() => void) => {
    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
    if (!nav) return () => {};

    const urls = [...nav.querySelectorAll<HTMLElement>('.bk-tab[data-nav]')].map((item) => item.dataset.nav);

    const run = () => {
        // 换页后旧 nav 可能已经不在文档里；桌面端底栏 display:none 时也不预取
        if (!nav.isConnected || nav.getClientRects().length === 0) return;
        if (!shouldPrefetch(currentConnection()) || reducedData()) return;
        for (const path of pickPrefetchTargets(window.location.pathname, urls)) {
            void prefetchPrimaryHtml(path, { allowedKeys: PRIMARY_TAB_KEY_SET });
        }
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
        if (event.shiftKey && document.activeElement === focusables[0]) {
            event.preventDefault();
            focusables[focusables.length - 1]?.focus();
        } else if (!event.shiftKey && document.activeElement === focusables[focusables.length - 1]) {
            event.preventDefault();
            focusables[0]?.focus();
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

/* ------------------------------------------------------------------ *
 * 4 大主 Tab 滚动位置记忆与轻切页
 * ------------------------------------------------------------------ */

const readSessionMemory = (): Record<string, number> => {
    try {
        const raw = window.sessionStorage?.getItem(SCROLL_MEMORY_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const out: Record<string, number> = {};
        for (const key of PRIMARY_TAB_KEYS) {
            const value = parsed?.[key];
            if (typeof value === 'number' && Number.isFinite(value) && value >= 0) out[key] = value;
        }
        return out;
    } catch {
        return {};
    }
};

const savePrimaryScrollForPath = (pathname: string): void => {
    if (!pathname || !isPrimaryTabPath(pathname)) return;
    const key = normalizePath(pathname);
    const y = Math.max(0, Math.round(window.scrollY || 0));
    primaryScrollMemory.set(key, y);
    try {
        // 只保留 4 个主 Tab 键，合并已有键后整体覆写一个小 JSON，不膨胀
        const next = { ...readSessionMemory(), [key]: y };
        const bounded: Record<string, number> = {};
        for (const k of PRIMARY_TAB_KEYS) if (typeof next[k] === 'number') bounded[k] = next[k];
        window.sessionStorage?.setItem(SCROLL_MEMORY_STORAGE_KEY, JSON.stringify(bounded));
    } catch {
        /* 隐私模式/禁用存储时退回纯内存 Map */
    }
};

const readPrimaryScroll = (key: string): number | undefined => {
    const cached = primaryScrollMemory.get(key);
    if (cached !== undefined) return cached;
    const stored = readSessionMemory()[key];
    if (stored !== undefined) primaryScrollMemory.set(key, stored);
    return stored;
};

/** 有界防二次跳动：恢复后短窗口内仅在用户未主动滚动且位置被异步高度挤偏时轻量重对齐。 */
const SCROLL_RESTORE_WINDOW_MS = 450;
let cancelActiveRestore: (() => void) | null = null;

const cancelScrollRestore = (): void => {
    cancelActiveRestore?.();
    cancelActiveRestore = null;
};

const scheduleScrollRestore = (targetY: number): void => {
    cancelScrollRestore();
    if (targetY <= 0) return;

    let cancelled = false;
    let timer: number | null = null;
    const startedAt = performance.now();

    const cleanup = () => {
        if (cancelled) return;
        cancelled = true;
        if (timer !== null) window.clearTimeout(timer);
        window.removeEventListener('wheel', onUserIntent);
        window.removeEventListener('touchstart', onUserIntent);
        window.removeEventListener('pointerdown', onUserIntent);
        window.removeEventListener('keydown', onUserIntent);
        document.removeEventListener('astro:before-preparation', onUserIntent);
        if (cancelActiveRestore === cleanup) cancelActiveRestore = null;
    };

    function onUserIntent() {
        cleanup();
    }

    const step = () => {
        if (cancelled) return;
        if (performance.now() - startedAt > SCROLL_RESTORE_WINDOW_MS) {
            cleanup();
            return;
        }
        const docHeight = document.documentElement?.scrollHeight || 0;
        const maxScroll = docHeight > 0 ? docHeight - (window.innerHeight || 0) : targetY;
        const delta = Math.abs((window.scrollY || 0) - targetY);
        // 懒加载把上方高度挤塌、或浏览器暂时截断最大滚动高度时，等下一轮高度长出来再对齐
        if (delta > 2 && maxScroll >= targetY - 4) {
            window.scrollTo({ top: targetY, left: 0, behavior: 'instant' });
        }
        timer = window.setTimeout(step, 60);
    };

    cancelActiveRestore = cleanup;
    window.addEventListener('wheel', onUserIntent, { passive: true });
    window.addEventListener('touchstart', onUserIntent, { passive: true });
    window.addEventListener('pointerdown', onUserIntent, { passive: true });
    window.addEventListener('keydown', onUserIntent, { passive: true });
    document.addEventListener('astro:before-preparation', onUserIntent);
    window.scrollTo({ top: targetY, left: 0, behavior: 'instant' });
    timer = window.setTimeout(step, 60);
};

const resetLightSwitchAttr = (): void => {
    delete document.documentElement.dataset.bkTabSwitch;
};

const clearTabClickFromBar = (): void => {
    tabClickFromBar = false;
    if (tabClickFromBarTimer !== null) {
        window.clearTimeout(tabClickFromBarTimer);
        tabClickFromBarTimer = null;
    }
};

/** 文档级、只绑一次的导航感知（点击 + ClientRouter 导航开始）。 */
let navigationBound = false;

const bindNavigation = (): void => {
    if (navigationBound) return;
    navigationBound = true;

    // 捕获阶段：在 ClientRouter 接管之前先把滑块移过去（或拦截当前主 Tab 的重复导航）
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

            let url: URL;
            try {
                url = new URL(link.href, window.location.href);
            } catch {
                return;
            }

            // 再点当前已激活主 Tab（纯路径无 query）：不在顶部则平滑回顶，已在顶部则不做无意义重载
            // 若当前或目标带 query，放行正常导航以清理/应用参数，不做回顶拦截
            if (
                isPrimaryTabPath(path) &&
                !url.hash &&
                !url.search &&
                !window.location.search &&
                normalizePath(window.location.pathname) === normalizePath(path)
            ) {
                event.preventDefault();
                event.stopPropagation();
                cancelScrollRestore();
                if ((window.scrollY || 0) > 10) {
                    window.scrollTo({ top: 0, left: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
                }
                return;
            }

            if (nav.contains(link)) {
                tabClickFromBar = true;
                if (tabClickFromBarTimer !== null) window.clearTimeout(tabClickFromBarTimer);
                tabClickFromBarTimer = window.setTimeout(clearTabClickFromBar, 1500);
            }
            optimisticTo(path, nav, tabItems(nav));
        },
        true
    );

    // 键盘回车、浏览器前进后退、站内程序化跳转都走这里
    document.addEventListener('astro:before-preparation', (rawEvent) => {
        const ev = rawEvent as Event & {
            to?: string | URL;
            from?: string | URL;
            navigationType?: string;
            sourceElement?: Element | null;
            formData?: FormData;
            signal?: AbortSignal;
            newDocument?: Document;
            loader?: () => Promise<void>;
        };
        // 每次新导航先清上一轮可能残留的轻切页标记与未完结恢复循环
        resetLightSwitchAttr();
        cancelScrollRestore();

        const to = ev.to;
        if (!to) {
            clearTabClickFromBar();
            return;
        }

        let toUrl: URL;
        let fromUrl: URL;
        try {
            toUrl = new URL(String(to), window.location.href);
            fromUrl = new URL(String(ev.from ?? window.location.href), window.location.href);
        } catch {
            clearTabClickFromBar();
            return;
        }

        const navigationType = ev.navigationType ?? 'push';

        // 离开前按 fromUrl 的真实路径记录当前主 Tab 的 scrollY（popstate 下 location 可能已指向目标页；
        // traverse 由原生 history 恢复滚动，query 视图也不覆写干净路径的记忆键）
        if (navigationType !== 'traverse' && !fromUrl.search) savePrimaryScrollForPath(fromUrl.pathname);

        const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
        if (nav) optimisticTo(toUrl.pathname, nav, tabItems(nav));

        const sourceEl = ev.sourceElement;
        const fromBarBySource = Boolean(sourceEl && typeof sourceEl.closest === 'function' && sourceEl.closest('[data-bk-tabs]'));
        const fromTabBar = fromBarBySource || tabClickFromBar;
        clearTabClickFromBar();

        const fromKey = normalizePath(fromUrl.pathname);
        const targetKey = normalizePath(toUrl.pathname);
        const lightSwitch =
            navigationType !== 'traverse' && isPrimaryTabPath(fromKey) && isPrimaryTabPath(targetKey) && fromKey !== targetKey;

        pendingNav = { targetKey, search: toUrl.search, navigationType, hasHash: Boolean(toUrl.hash), fromTabBar, lightSwitch };
        if (lightSwitch) {
            document.documentElement.dataset.bkTabSwitch = 'on';
        }

        // 命中主 Tab 内存预取缓存时直接解析 newDocument（跳过网络请求，兼容 iOS Safari）。
        // 严格排除 traverse、formData、?query 与 #hash，并兼容 toc-view-transition 的命名逻辑。
        if (
            navigationType !== 'traverse' &&
            !ev.formData &&
            !toUrl.search &&
            !toUrl.hash &&
            isPrimaryTabPath(targetKey) &&
            typeof ev.loader === 'function'
        ) {
            const cachedHtml = getCachedPrimaryHtml(toUrl, PRIMARY_TAB_KEY_SET);
            if (cachedHtml) {
                const prevLoader = ev.loader;
                ev.loader = async () => {
                    if (ev.signal?.aborted) return;
                    try {
                        const parsed = buildCachedDocument(cachedHtml);
                        if (!parsed) {
                            await prevLoader();
                            return;
                        }
                        ev.newDocument = parsed;
                        await preloadMissingStylesheets(parsed, document);
                        applyTocViewTransitionNames(parsed);
                    } catch {
                        await prevLoader();
                    }
                };
            }
        }
    });

    // 主 Tab 互切：跳过整页 View Transition 动画（DOM 照常 swap），底栏保持纯活 DOM 真滑动
    document.addEventListener('astro:before-swap', (rawEvent) => {
        const ev = rawEvent as Event & {
            newDocument?: Document;
            viewTransition?: { skipTransition?: () => void; ready?: Promise<unknown> };
        };
        // 保留设备降级标记：swapRootAttributes 会覆写 html 属性，避免低端机首次切页后丢失 data-bk-lite
        const currentLite = document.documentElement.dataset.bkLite;
        if (currentLite && ev.newDocument?.documentElement) {
            ev.newDocument.documentElement.dataset.bkLite = currentLite;
        }

        // 降级/纯 CSS 模式下 Astro swapBodyElement 重挂 persisted nav 会触发 transitioncancel；
        // 在 swap 前记下 .bk-glide 当前 tx，after-swap 后用 Web Animation 接续滑完剩余航程
        pendingGlideResume = null;
        if (pendingNav?.lightSwitch && !reducedMotion()) {
            const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
            const glide = nav?.querySelector<HTMLElement>('.bk-glide');
            if (nav && glide && !nav.classList.contains('is-gl-active')) {
                const fromIndex = indexForPath(tabItems(nav), window.location.pathname);
                pendingGlideResume = { fromTx: currentTranslateX(glide), fromIndex };
            }
        }

        if (!pendingNav?.lightSwitch) return;
        if (!reducedMotion()) markTabGlideWindow(320);
        try {
            // skipTransition() 会 reject ready（AbortError），Astro 只为内部 abort 兜底，外部调用须自行吞掉避免 unhandledrejection
            ev.viewTransition?.ready?.catch?.(() => {});
            ev.viewTransition?.skipTransition?.();
        } catch {
            /* 已被浏览器自动跳过时忽略 */
        }
    });

    document.addEventListener('astro:after-swap', () => {
        resetLightSwitchAttr();
        // 持久化底栏按最终真实地址对齐（非 instant hack，残留偏差也走同一 CSS 曲线平滑归位）
        syncActive();

        const glideResume = pendingGlideResume;
        pendingGlideResume = null;
        if (glideResume && !reducedMotion()) {
            const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
            const glide = nav?.querySelector<HTMLElement>('.bk-glide');
            const targetIndex = Number.parseInt(nav?.dataset.bkIndex ?? '-1', 10);
            if (nav && glide && typeof glide.animate === 'function' && !nav.classList.contains('is-gl-active') && targetIndex >= 0) {
                const slotW = glide.getBoundingClientRect().width;
                const targetTx = targetIndex * slotW;
                const dist = Math.abs(targetTx - glideResume.fromTx);
                if (slotW > 0 && dist > 2) {
                    const spanDist = Math.abs(targetIndex - glideResume.fromIndex) * slotW;
                    const duration = Math.round(300 * Math.min(1, Math.max(0.35, spanDist > 0 ? dist / spanDist : 1)));
                    cancelGlideAnim();
                    animateGlide(glide, glideResume.fromTx, targetTx, duration);
                }
            }
        }

        const navState = pendingNav;
        pendingNav = null;
        if (!navState) return;
        if (navState.lightSwitch && !reducedMotion()) {
            markTabGlideWindow(320);
        }
        if (navState.navigationType === 'traverse' || navState.hasHash || navState.search || window.location.search || !navState.fromTabBar) return;
        if (!isPrimaryTabPath(navState.targetKey) || normalizePath(window.location.pathname) !== navState.targetKey) return;

        const savedY = readPrimaryScroll(navState.targetKey);
        if (savedY !== undefined && savedY > 0) scheduleScrollRestore(savedY);
    });

    document.addEventListener('astro:page-load', () => {
        // 若导航在 before-swap 前被取消/中止，及时清理轻切页属性，绝不残留影响下次快照
        if (!document.documentElement.hasAttribute('data-astro-transition')) resetLightSwitchAttr();
    });

    // 触屏兜底：手指按下去就取，不等 click（部分机型 click 会晚 100ms+）
    document.addEventListener(
        'touchstart',
        (event) => {
            const link = navLinkOf(event.target);
            if (!link) return;
            const path = sameOriginPath(link);
            if (path) {
                try {
                    const url = new URL(link.href, window.location.href);
                    const cleanPrimary = isPrimaryTabPath(path) && !url.search && !url.hash;
                    prefetchPath(path, cleanPrimary);
                } catch {
                    prefetchPath(path, false);
                }
            }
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
        // WebGL2 底栏透镜先挂载并标记 data-bk-gl-tabs=on，lens.ts 内旧 SVG 拖动自动让位
        const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
        const webglTabs = nav ? bindTabWebgl(nav) : null;
        const stopLens = bindLenses();
        return () => {
            cancelPrefetch();
            cleanupSheet();
            stopLens();
            // 先挂起保留上下文；若 transition:persist 未保留该 nav，astro:after-swap 内会自动 destroy 释放资源
            webglTabs?.suspend();
        };
    });
}
