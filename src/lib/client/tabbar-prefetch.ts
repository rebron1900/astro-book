/**
 * 底栏预取：把「点了才开始下载」变成「空闲时已经躺在缓存里」。
 *
 * 只预取文档（`<link rel="prefetch" as="document">`），由浏览器按最低优先级排队；
 * 不做 `fetch()`：那会把完整 HTML 拉进 JS 内存，换页时 ClientRouter 仍要走一遍缓存查找，
 * 收益一样但多占一份内存。
 *
 * 三条硬规则（省流量是底线，宁可慢也不多烧用户的流量）：
 * 1. `navigator.connection.saveData` 为真时一个都不取；
 * 2. `effectiveType` 是 `slow-2g` / `2g` 时不取；
 * 3. 同一地址只插一次 link，当前页永不预取。
 *
 * 纯函数部分（`shouldPrefetch` / `pickPrefetchTargets`）不碰 DOM，方便在 node 环境单测；
 * DOM 部分只有 `prefetchDocument`，内部自己判重。
 */

/** 明确不值得预取的网络档位；3g 允许（预取本身是空闲、低优先级）。 */
export const PREFETCH_BLOCKED_EFFECTIVE_TYPES = ['slow-2g', '2g'] as const;

/** `navigator.connection` 里我们关心的两个字段（Safari 没有这个对象）。 */
export interface NetworkInformationLike {
    saveData?: boolean;
    effectiveType?: string;
}

/**
 * 能不能预取。没有 `navigator.connection`（Safari / Firefox）按「能」处理：
 * 这两个浏览器没有省流量开关，也没有可信的档位信息。
 */
export function shouldPrefetch(connection?: NetworkInformationLike | null): boolean {
    if (!connection) return true;
    if (connection.saveData === true) return false;
    const type = String(connection.effectiveType ?? '').toLowerCase();
    return !(PREFETCH_BLOCKED_EFFECTIVE_TYPES as readonly string[]).includes(type);
}

const ORIGIN = 'https://prefetch.invalid';

/** 去掉尾斜杠再比，`/activity/` 与 `/activity` 视为同一页。 */
const normalize = (path: string): string => {
    const trimmed = path.replace(/\/+$/, '');
    return trimmed === '' ? '/' : trimmed;
};

/**
 * 从候选地址里挑出这一轮要预取的地址（保持原有顺序、去重、跳过当前页与站外）。
 * `done` 传入已经预取过的地址集合，避免换页后重复插 link。
 */
export function pickPrefetchTargets(pathname: string, urls: (string | undefined | null)[], done?: ReadonlySet<string>): string[] {
    const current = normalize(pathname);
    const seen = new Set<string>();
    const picked: string[] = [];

    for (const raw of urls) {
        if (!raw) continue;
        let url: URL;
        try {
            url = new URL(raw, ORIGIN);
        } catch {
            continue;
        }
        if (url.origin !== ORIGIN) continue;
        const key = normalize(url.pathname);
        if (key === current) continue;
        if (seen.has(key) || done?.has(key)) continue;
        seen.add(key);
        // 输出保留原始尾斜杠：静态站的目录地址 /activity/ 与 /activity 不是同一个文件
        picked.push(url.pathname);
    }

    return picked;
}

/** 已经插过 link 的地址；模块级，跨页保留（浏览器缓存是否还在由浏览器决定）。 */
const prefetched = new Set<string>();

/** 插入一条低优先级预取；同一地址只插一次。返回是否真的插了。 */
export function prefetchDocument(path: string): boolean {
    if (typeof document === 'undefined') return false;
    const key = normalize(path);
    if (prefetched.has(key)) return false;
    prefetched.add(key);

    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'document';
    // 用原始路径：静态站的 /activity/ 与 /activity 不是一个地址，去掉尾斜杠会 404/多一跳
    link.href = path;
    document.head.append(link);
    return true;
}

/** 测试用：清空模块级去重表（也允许页面在需要时手动重置）。 */
export function resetPrefetchCache(): void {
    prefetched.clear();
}

/** 当前网络信息；没有就返回 undefined。 */
export function currentConnection(): NetworkInformationLike | undefined {
    if (typeof navigator === 'undefined') return undefined;
    return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}

/* ------------------------------------------------------------------ */
/* 页面内接线：空闲预取常驻入口、展开「更多」时取浮层入口、touchstart 兜底 */
/* ------------------------------------------------------------------ */

/** 空闲预取的兜底延迟（没有 requestIdleCallback 的浏览器）。 */
const IDLE_FALLBACK_MS = 1500;
const IDLE_TIMEOUT_MS = 2500;

/** 用户明确省流量（Save-Data / 减少数据用量）时不预取。 */
const reducedData = (): boolean =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-data: reduce)').matches;

/** 站内地址才算数（外链点了也不会走 ClientRouter）。 */
const sameOriginPath = (link: HTMLAnchorElement): string | null => {
    try {
        const url = new URL(link.href, window.location.href);
        return url.origin === window.location.origin ? url.pathname : null;
    } catch {
        return null;
    }
};

/** 网络允许时插一条预取；省流量模式下什么都不做。 */
const prefetchPath = (path: string): void => {
    if (!shouldPrefetch(currentConnection()) || reducedData()) return;
    prefetchDocument(path);
};

/** 底栏或「更多」浮层里的链接；返回 null 表示这次事件与我们无关。 */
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
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
        .requestIdleCallback;
    if (typeof idle === 'function') idleId = idle(run, { timeout: IDLE_TIMEOUT_MS });
    else timer = window.setTimeout(run, IDLE_FALLBACK_MS);

    return () => {
        if (idleId !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
        if (timer !== null) window.clearTimeout(timer);
    };
};

/** 「更多」浮层里的入口：展开的那一刻再取，收起时不占带宽。 */
export function prefetchMoreLinks(sheet: HTMLElement): void {
    for (const link of sheet.querySelectorAll<HTMLAnchorElement>('.bk-more-list a[href]')) {
        const path = sameOriginPath(link);
        if (path) prefetchPath(path);
    }
}

/** 触屏兜底：手指按下去就取，不等 click（部分机型 click 会晚 100ms+）。 */
let touchBound = false;

const bindTouchPrefetch = (): void => {
    if (touchBound) return;
    touchBound = true;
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

/**
 * 每次 `astro:page-load` 调用：排一次常驻入口的空闲预取。
 * 返回清理函数（换页时撤掉还没执行的空闲任务）；触屏监听只绑一次。
 */
export function bindTabPrefetch(): () => void {
    bindTouchPrefetch();
    return scheduleTabPrefetch();
}
