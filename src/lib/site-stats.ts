/**
 * 站点统计（PV / 点赞）纯模块：默认走 `less` 的 Callit `site-stats`。
 *
 * 这一层不碰 DOM，服务端渲染与浏览器脚本共用，也便于 Vitest 单测。
 * 后端冻结契约：
 * - 页面 key 与原 Artalk 的 pageKey 完全一致（pathname 末尾补一个斜杠），
 *   这样历史 PV / 点赞数据迁移后可以无缝对上；
 * - `GET  /api/stats?key=<pageKey>` → `{ ok, key, pv, likes }`
 * - `POST /api/stats { key, op: 'pv' }` → `{ ok, key, pv, likes, counted }`
 * - `POST /api/stats { key, op: 'like' | 'unlike' }` → `{ ok, key, pv, likes, liked }`
 *
 * localStorage 只记「本浏览器」的状态：
 * - `site_like:v1`：`{ "<pageKey>": 1 }`，判断是否已赞；
 * - `site_pv:v1`：`{ "<pageKey>": <时间戳> }`，判断本浏览器是否已经贡献过 PV。
 * 旧版 Artalk 的 `artalk_like:1900'Blog:<pageKey>` 仍会被读取（老访客的首屏状态不丢），
 * 取消点赞时同时清掉新旧 key。
 */

/** 与 Reaction 共用同一个 Callit；可用 PUBLIC_STATS_API_BASE 覆盖，便于本地联调。 */
export const STATS_API_BASE =
    ((import.meta.env.PUBLIC_STATS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') ||
    'https://less.190102.xyz:4433';

/** 本浏览器「已赞」页面集合（JSON 对象） */
export const SITE_LIKE_STORE_KEY = 'site_like:v1';
/** 本浏览器「已贡献 PV」页面集合（JSON 对象，值记时间戳） */
export const SITE_PV_STORE_KEY = 'site_pv:v1';

/** 旧版点赞 key 里的站点名；只用于兼容读取与清理 */
export const LEGACY_ARTALK_SITE = "1900'Blog";

export interface PageStats {
    key: string;
    pv: number;
    likes: number;
}

export interface PageStatsMutation extends PageStats {
    /** 仅 `op: 'pv'` 返回：本次是否真的 +1 */
    counted?: boolean;
    /** 仅点赞 / 取消点赞返回：当前浏览器是否已赞 */
    liked?: boolean;
}

/** 与 Artalk.init 的 pageKey 完全一致：pathname 末尾补一个斜杠 */
export function normalizePageKey(pathname?: string): string {
    const path = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
    return path.replace(/\/?$/, '/');
}

/** 旧版 Artalk 点赞标记的 key，仅用于兼容读取 */
export function legacyLikeKey(pageKey = normalizePageKey()): string {
    return `artalk_like:${LEGACY_ARTALK_SITE}:${pageKey}`;
}

/** 旧版 Artalk PV 标记的 key，仅用于判断老访客是否已经计过 PV */
export function legacyPvKey(pageKey = normalizePageKey()): string {
    return `artalk_pv:${LEGACY_ARTALK_SITE}:${pageKey}`;
}

function storage(): Storage | null {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null;
    } catch {
        // 隐私模式 / 存储被禁用时可能抛错
        return null;
    }
}

function readStore(key: string): Record<string, unknown> {
    try {
        const raw = storage()?.getItem(key);
        if (!raw) return {};
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed as Record<string, unknown>;
    } catch {
        return {};
    }
}

function writeStore(key: string, value: Record<string, unknown>): void {
    try {
        storage()?.setItem(key, JSON.stringify(value));
    } catch {
        // 存储不可用时只是无法记住状态，不影响计数本身
    }
}

/** 本浏览器是否给该页面点过赞（兼容旧版 Artalk 标记）。 */
export function hasLikedLocally(pageKey = normalizePageKey()): boolean {
    if (readStore(SITE_LIKE_STORE_KEY)[pageKey]) return true;
    try {
        return !!storage()?.getItem(legacyLikeKey(pageKey));
    } catch {
        return false;
    }
}

export function markLikedLocally(pageKey = normalizePageKey()): void {
    const store = readStore(SITE_LIKE_STORE_KEY);
    store[pageKey] = 1;
    writeStore(SITE_LIKE_STORE_KEY, store);
}

/** 取消点赞：新 key 与旧 Artalk key 一起清，避免老访客下次打开又显示「已赞」。 */
export function clearLikedLocally(pageKey = normalizePageKey()): void {
    const store = readStore(SITE_LIKE_STORE_KEY);
    delete store[pageKey];
    writeStore(SITE_LIKE_STORE_KEY, store);
    try {
        storage()?.removeItem(legacyLikeKey(pageKey));
    } catch {
        // 存储不可用时没有残留可清
    }
}

/** 本浏览器是否已经给该页面贡献过 PV（兼容旧版 Artalk 标记）。 */
export function hasCountedPvLocally(pageKey = normalizePageKey()): boolean {
    if (readStore(SITE_PV_STORE_KEY)[pageKey]) return true;
    try {
        return !!storage()?.getItem(legacyPvKey(pageKey));
    } catch {
        return false;
    }
}

export function markPvCountedLocally(pageKey = normalizePageKey(), at = Date.now()): void {
    const store = readStore(SITE_PV_STORE_KEY);
    store[pageKey] = at;
    writeStore(SITE_PV_STORE_KEY, store);
}

function toCount(value: unknown): number {
    const count = Number(value);
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

function toStats(payload: Record<string, unknown>, fallbackKey: string): PageStats {
    return {
        key: typeof payload.key === 'string' ? payload.key : fallbackKey,
        pv: toCount(payload.pv),
        likes: toCount(payload.likes)
    };
}

function apiUrl(path: string): string {
    return `${STATS_API_BASE}${path}`;
}

async function readPayload(res: Response): Promise<Record<string, unknown>> {
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload || payload.ok !== true) throw new Error('Stats API bad payload');
    return payload;
}

/** 读取某页当前 PV / 点赞数（不计数）。 */
export async function fetchPageStats(
    pageKey = normalizePageKey(),
    fetcher: typeof fetch = fetch
): Promise<PageStats> {
    const res = await fetcher(apiUrl(`/api/stats?key=${encodeURIComponent(pageKey)}`), {
        headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`Stats API failed: ${res.status}`);
    return toStats(await readPayload(res), pageKey);
}

/** 给某页 PV +1，返回最新 PV / 点赞数。 */
export async function recordPagePv(
    pageKey = normalizePageKey(),
    fetcher: typeof fetch = fetch
): Promise<PageStatsMutation> {
    const res = await fetcher(apiUrl('/api/stats'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ key: pageKey, op: 'pv' })
    });
    if (!res.ok) throw new Error(`Stats API failed: ${res.status}`);
    const payload = await readPayload(res);
    return {
        ...toStats(payload, pageKey),
        counted: payload.counted === true
    };
}

/** 点赞 / 取消点赞：按调用方传入的当前状态决定发 `like` 还是 `unlike`。 */
export async function togglePageLike(
    pageKey = normalizePageKey(),
    liked = false,
    fetcher: typeof fetch = fetch
): Promise<PageStatsMutation> {
    const res = await fetcher(apiUrl('/api/stats'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ key: pageKey, op: liked ? 'unlike' : 'like' })
    });
    if (!res.ok) throw new Error(`Stats API failed: ${res.status}`);
    const payload = await readPayload(res);
    return {
        ...toStats(payload, pageKey),
        liked: payload.liked === true
    };
}
