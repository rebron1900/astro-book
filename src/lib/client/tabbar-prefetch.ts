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

/** 已经插过 link 的地址；模块级，跨页保留。真正作数的是 head 里那条 link，见 `linkInHead`。 */
const prefetched = new Set<string>();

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

/** 测试用：清空模块级去重表（也允许页面在需要时手动重置）。 */
export function resetPrefetchCache(): void {
    prefetched.clear();
}

/** 当前网络信息；没有就返回 undefined。 */
export function currentConnection(): NetworkInformationLike | undefined {
    if (typeof navigator === 'undefined') return undefined;
    return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}
