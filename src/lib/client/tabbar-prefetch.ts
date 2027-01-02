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

/** 主 Tab HTML 内存缓存上限与有效期（兼容不支持 <link rel="prefetch"> 的 iOS Safari）。 */
export const PRIMARY_PREFETCH_CACHE_MAX = 4;
export const PRIMARY_PREFETCH_TTL_MS = 5 * 60 * 1000;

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

/** 已经插过 link 的地址；模块级，跨页保留。真正作数的是 head 里那条 link，见 `linkInHead`。 */
const prefetched = new Set<string>();

interface CachedHtmlEntry {
    path: string;
    html: string;
    fetchedAt: number;
}

const htmlCache = new Map<string, CachedHtmlEntry>();
const inFlightHtml = new Map<string, Promise<boolean>>();

/** 仅允许同源、无 ?query、无 #hash 且属于目标集合的主 Tab URL 命中或写入内存缓存。 */
export function isCleanPrimaryPrefetchUrl(rawUrl: string | URL, origin: string, allowedKeys?: ReadonlySet<string>): string | null {
    let url: URL;
    try {
        url = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl), origin);
    } catch {
        return null;
    }
    if (url.origin !== origin) return null;
    if (url.search || url.hash) return null;
    const key = normalize(url.pathname);
    if (allowedKeys && !allowedKeys.has(key)) return null;
    return key;
}

function pruneHtmlCache(now: number): void {
    for (const [key, entry] of htmlCache) {
        if (now - entry.fetchedAt >= PRIMARY_PREFETCH_TTL_MS) htmlCache.delete(key);
    }
    while (htmlCache.size > PRIMARY_PREFETCH_CACHE_MAX) {
        const oldestKey = htmlCache.keys().next().value;
        if (oldestKey === undefined) break;
        htmlCache.delete(oldestKey);
    }
}

/** 写入主 Tab HTML 内存缓存（带 TTL 与容量上限）。 */
export function setCachedPrimaryHtml(path: string, html: string, now = Date.now(), allowedKeys?: ReadonlySet<string>): boolean {
    if (!html) return false;
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ORIGIN;
    const key = isCleanPrimaryPrefetchUrl(path, origin, allowedKeys);
    if (!key) return false;
    htmlCache.delete(key);
    htmlCache.set(key, { path, html, fetchedAt: now });
    pruneHtmlCache(now);
    return true;
}

/** 读取未过期的主 Tab HTML 内存缓存；带 ?query / #hash / 过期一律返回 null。 */
export function getCachedPrimaryHtml(rawUrl: string | URL, allowedKeys?: ReadonlySet<string>, now = Date.now()): string | null {
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ORIGIN;
    const key = isCleanPrimaryPrefetchUrl(rawUrl, origin, allowedKeys);
    if (!key) return null;
    const entry = htmlCache.get(key);
    if (!entry) return null;
    if (now - entry.fetchedAt >= PRIMARY_PREFETCH_TTL_MS) {
        htmlCache.delete(key);
        return null;
    }
    return entry.html;
}

/** 低优先级 fetch 预热主 Tab HTML 到内存（iOS Safari 忽略 link rel=prefetch 也能秒切）。 */
export function prefetchPrimaryHtml(
    path: string,
    options: { allowedKeys?: ReadonlySet<string>; now?: () => number } = {}
): Promise<boolean> {
    if (typeof fetch !== 'function') return Promise.resolve(false);
    if (!shouldPrefetch(currentConnection())) return Promise.resolve(false);
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ORIGIN;
    const key = isCleanPrimaryPrefetchUrl(path, origin, options.allowedKeys);
    if (!key || key === currentPath()) return Promise.resolve(false);

    const nowFn = options.now ?? Date.now;
    if (getCachedPrimaryHtml(path, options.allowedKeys, nowFn()) !== null) return Promise.resolve(false);
    const pending = inFlightHtml.get(key);
    if (pending) return pending;

    let req: Promise<Response>;
    try {
        req = fetch(path, { credentials: 'same-origin', priority: 'low' } as RequestInit);
    } catch {
        return Promise.resolve(false);
    }

    const task = req
        .then(async (response) => {
            if (!response.ok) return false;
            const contentType = response.headers?.get?.('content-type') ?? '';
            if (contentType && !contentType.toLowerCase().includes('text/html')) return false;
            if (response.redirected && response.url) {
                const finalKey = isCleanPrimaryPrefetchUrl(response.url, origin, options.allowedKeys);
                if (finalKey !== key) return false;
            }
            const html = await response.text();
            if (!html || !html.includes('astro-view-transitions-enabled')) return false;
            return setCachedPrimaryHtml(path, html, nowFn(), options.allowedKeys);
        })
        .catch(() => false)
        .finally(() => {
            inFlightHtml.delete(key);
        });

    inFlightHtml.set(key, task);
    return task;
}

/** 用缓存 HTML 解析成与 Astro defaultLoader 语义一致的 Document；校验失败返回 null 回落网络。 */
export function buildCachedDocument(html: string): Document | null {
    if (typeof DOMParser === 'undefined' || !html) return null;
    try {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        doc.querySelectorAll('noscript').forEach((el) => el.remove());
        if (!doc.querySelector('[name="astro-view-transitions-enabled"]')) return null;
        return doc;
    } catch {
        return null;
    }
}

/** 预加载新文档中当前页面尚未拥有的外链样式表，防止缓存直切出现 FOUC。 */
export async function preloadMissingStylesheets(newDoc: Document, currentDoc: Document = document, timeoutMs = 2000): Promise<void> {
    if (typeof currentDoc === 'undefined' || !newDoc) return;
    const base = typeof window !== 'undefined' ? window.location?.href : ORIGIN;
    const loaded = new Set<string>();
    for (const el of currentDoc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')) {
        try {
            loaded.add(new URL(el.getAttribute('href') ?? el.href, base).href);
        } catch {
            /* ignore */
        }
    }
    const missing: string[] = [];
    for (const el of newDoc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')) {
        try {
            const href = new URL(el.getAttribute('href') ?? el.href, base).href;
            if (!loaded.has(href)) missing.push(href);
        } catch {
            /* ignore */
        }
    }
    if (!missing.length) return;
    const waiters = missing.map(
        (href) =>
            new Promise<void>((resolve) => {
                const link = currentDoc.createElement('link');
                link.rel = 'stylesheet';
                link.href = href;
                const timer = setTimeout(resolve, timeoutMs);
                const done = () => {
                    clearTimeout(timer);
                    resolve();
                };
                link.addEventListener('load', done, { once: true });
                link.addEventListener('error', done, { once: true });
                currentDoc.head?.append(link);
            })
    );
    await Promise.all(waiters);
}

/** 当前页面的路径；没有 window（node 单测）时返回 null。 */
const currentPath = (): string | null => {
    if (typeof window === 'undefined') return null;
    const pathname = window.location?.pathname;
    return typeof pathname === 'string' && pathname !== '' ? normalize(pathname) : null;
};

/**
 * head 里是否已经有这个地址的预取 link。
 * 返回 null 表示没法核对（没有 querySelectorAll 的极简环境），调用方按「已插过」处理。
 * 必须看 DOM：ClientRouter 换页会重建 head，内存集合记着「取过了」但 link 已经不在了。
 */
const linkInHead = (key: string): boolean | null => {
    if (typeof document === 'undefined') return null;
    const head = document.head as HTMLElement | undefined;
    if (!head || typeof head.querySelectorAll !== 'function') return null;

    const base = typeof window !== 'undefined' ? window.location?.href : undefined;
    for (const link of head.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"][as="document"]')) {
        const raw = typeof link.getAttribute === 'function' ? (link.getAttribute('href') ?? '') : link.href;
        try {
            if (normalize(new URL(raw, base).pathname) === key) return true;
        } catch {
            continue;
        }
    }
    return false;
};

/** 插入一条低优先级预取；当前页永不预取，同一地址在 head 里只留一条。返回是否真的插了。 */
export function prefetchDocument(path: string): boolean {
    if (typeof document === 'undefined') return false;
    const key = normalize(path);
    // 硬规则 3：当前页永不预取（点自己这一格、浮层里含当前页时都走这里）
    if (key === currentPath()) return false;

    if (prefetched.has(key)) {
        const present = linkInHead(key);
        if (present !== false) return false;
        // head 被换页重建过：内存记录作废，往下重新插一条
    }

    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'document';
    // 用原始路径：静态站的 /activity/ 与 /activity 不是一个地址，去掉尾斜杠会 404/多一跳
    link.href = path;
    document.head.append(link);
    prefetched.add(key);
    return true;
}

/** 测试用：清空模块级去重表与主 Tab HTML 内存缓存。 */
export function resetPrefetchCache(): void {
    prefetched.clear();
    htmlCache.clear();
    inFlightHtml.clear();
}

/** 当前网络信息；没有就返回 undefined。 */
export function currentConnection(): NetworkInformationLike | undefined {
    if (typeof navigator === 'undefined') return undefined;
    return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}
