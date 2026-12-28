/**
 * 左上角「正在看」纯函数层（解析、缓存、进度与文案格式化）。
 * 不访问 document / window / sessionStorage，存储由调用方注入，便于 Vitest 直接覆盖边界。
 * 与后端 Callit `/now-watching` 契约一一对应：
 * - 200 `{ active:false }` → inactive（清空观影态）
 * - 200 `{ active:true, ... }` 且 type 为 Movie / Episode → active
 * - 其余结构（含非 Movie/Episode 的 active:true）→ invalid（前端保留上一次状态，不渲染脏数据）
 */

export const NOW_WATCHING_CACHE_KEY = 'brand-watch:last-watch';
export const NOW_WATCHING_CACHE_TTL_MS = 2 * 60 * 1000;
export const LISTEN_CACHE_KEY = 'brand-listen:last-play';
export const LISTEN_CACHE_TTL_MS = 2 * 60 * 1000;
export const WATCH_ROOT_CLASS = 'brand-watching';
export const WATCH_PAUSED_ROOT_CLASS = 'brand-watch-paused';
export const LISTEN_ROOT_CLASS = 'brand-listening';
export const DEFAULT_NOW_WATCHING_URL = 'https://less.190102.xyz:4433/api/astro-sync-hub/now-watching';

/**
 * 封面白名单：兼容历史站内 `/emby-cover/<id>.jpg` 路径，并放行受信任的 https 外链域名。
 * 用 URL 解析精确校验 protocol / hostname / port / userinfo，杜绝 `image.tmdb.org.evil.com`
 * 或 `image.tmdb.org@evil.com` 之类绕过；外链域名与 less `/cover/music` 输出一致。
 */
const LEGACY_COVER_RE = /^\/emby-cover\/[A-Za-z0-9_-]{1,64}\.jpg$/;

function hostInDomain(hostname: string, domain: string): boolean {
    return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function isAllowedCoverUrl(value: string): boolean {
    if (LEGACY_COVER_RE.test(value)) return true;
    try {
        const u = new URL(value);
        if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
        const h = u.hostname.toLowerCase();
        if (h === 'image.tmdb.org') return u.pathname.startsWith('/t/p/');
        return hostInDomain(h, 'music.126.net') || hostInDomain(h, 'mzstatic.com') || h === 'wsrv.nl';
    } catch {
        return false;
    }
}

export interface NowWatchingData {
    type: 'Movie' | 'Episode';
    /** 卡片主标题：剧集优先取剧名（seriesTitle），电影取片名 */
    title: string;
    /** 单集副标题（剧集的原始单集名，与主标题不同时保留） */
    episodeTitle: string;
    seriesTitle: string;
    season?: number;
    episode?: number;
    /** 事件快照进度（秒），不是实时走秒值 */
    positionSeconds: number;
    durationSeconds?: number;
    paused: boolean;
    /** 可信外链封面 URL（TMDB / 网易云 / iTunes / wsrv）或兼容的站内相对路径；为空由前端首字渐变兜底 */
    coverUrl: string;
    /** 快照时间（epoch 毫秒） */
    updatedAt: number;
    hue: number;
}

export type NowWatchingParseResult = { kind: 'active'; data: NowWatchingData } | { kind: 'inactive' } | { kind: 'invalid' };

export interface NowWatchingCache {
    data: NowWatchingData;
    savedAt: number;
}

type ReadStorage = Pick<Storage, 'getItem'> | null | undefined;
type WriteStorage = Pick<Storage, 'setItem' | 'removeItem'> | null | undefined;

function hashHue(text: string): number {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(hash) % 360;
}

function cleanText(value: unknown, maxLen: number): string {
    if (typeof value !== 'string') return '';
    // 直接去掉控制字符避免拼接断词（如「片\u0000名」变成「片 名」），再折叠普通空白
    return value
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}

function toNonNegInt(value: unknown): number | undefined {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return undefined;
    return Math.floor(n);
}

function toPositiveNum(value: unknown): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
    return value;
}

function toNonNegNum(value: unknown): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
    return value;
}

function sanitizeWatchRecord(raw: Record<string, unknown>, nowMs: number): NowWatchingData | null {
    const type = raw.type === 'Movie' || raw.type === 'Episode' ? raw.type : null;
    if (!type) return null;
    const rawTitle = cleanText(raw.title, 160);
    const seriesTitle = type === 'Episode' ? cleanText(raw.seriesTitle, 120) : '';
    if (!rawTitle && !seriesTitle) return null;

    const title = type === 'Episode' ? seriesTitle || rawTitle : rawTitle || seriesTitle;
    const episodeTitle = type === 'Episode' && seriesTitle && rawTitle && rawTitle !== seriesTitle ? rawTitle : '';

    const season = type === 'Episode' ? toNonNegInt(raw.season) : undefined;
    const episode = type === 'Episode' ? toNonNegInt(raw.episode) : undefined;
    const positionSeconds = Math.floor(toNonNegNum(raw.positionSeconds) ?? 0);
    const durationSecondsRaw = toPositiveNum(raw.durationSeconds);
    const durationSeconds = durationSecondsRaw !== undefined ? Math.floor(durationSecondsRaw) : undefined;
    const updatedAtRaw = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? raw.updatedAt : nowMs;
    const coverUrl = typeof raw.coverUrl === 'string' && isAllowedCoverUrl(raw.coverUrl) ? raw.coverUrl : '';

    return {
        type,
        title,
        episodeTitle,
        seriesTitle,
        ...(season !== undefined ? { season } : {}),
        ...(episode !== undefined ? { episode } : {}),
        positionSeconds,
        ...(durationSeconds !== undefined && durationSeconds > 0 ? { durationSeconds } : {}),
        paused: raw.paused === true,
        coverUrl,
        updatedAt: updatedAtRaw,
        hue: hashHue(`${type}\u0000${title}\u0000${seriesTitle}`)
    };
}

export function parseNowWatchingResponse(json: unknown, nowMs: number = Date.now()): NowWatchingParseResult {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { kind: 'invalid' };
    const obj = json as Record<string, unknown>;
    if (obj.active === false) return { kind: 'inactive' };
    if (obj.active !== true) return { kind: 'invalid' };
    const data = sanitizeWatchRecord(obj, nowMs);
    return data ? { kind: 'active', data } : { kind: 'invalid' };
}

export function readNowWatchingCache(storage: ReadStorage, nowMs: number = Date.now()): NowWatchingCache | null {
    if (!storage) return null;
    try {
        const raw = storage.getItem(NOW_WATCHING_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<NowWatchingCache> | null;
        if (!parsed || typeof parsed.savedAt !== 'number' || !parsed.data || typeof parsed.data !== 'object') return null;
        if (nowMs - parsed.savedAt >= NOW_WATCHING_CACHE_TTL_MS) return null;
        const data = sanitizeWatchRecord(parsed.data as unknown as Record<string, unknown>, nowMs);
        return data ? { data, savedAt: parsed.savedAt } : null;
    } catch {
        return null;
    }
}

export function writeNowWatchingCache(storage: WriteStorage, data: NowWatchingData | null, nowMs: number = Date.now()): void {
    if (!storage) return;
    try {
        if (!data) storage.removeItem(NOW_WATCHING_CACHE_KEY);
        else storage.setItem(NOW_WATCHING_CACHE_KEY, JSON.stringify({ data, savedAt: nowMs }));
    } catch {
        // 隐私模式等不可写场景忽略，退回每次轮询
    }
}

/** 供首屏内联脚本与防闪烁单测核对：sessionStorage 里是否有未过期的听歌缓存。 */
export function hasFreshListenCache(storage: ReadStorage, nowMs: number = Date.now()): boolean {
    if (!storage) return false;
    try {
        const raw = storage.getItem(LISTEN_CACHE_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw) as { track?: { title?: unknown }; savedAt?: unknown } | null;
        return Boolean(
            parsed &&
                typeof parsed.savedAt === 'number' &&
                nowMs - parsed.savedAt < LISTEN_CACHE_TTL_MS &&
                parsed.track &&
                typeof parsed.track.title === 'string' &&
                parsed.track.title
        );
    } catch {
        return false;
    }
}

export function formatSeasonEpisode(season?: number, episode?: number): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    if (season !== undefined && episode !== undefined) return `S${pad(season)}E${pad(episode)}`;
    if (episode !== undefined) return `E${pad(episode)}`;
    if (season !== undefined) return `S${pad(season)}`;
    return '';
}

/** 影视时间码：不足 1 小时 `m:ss`，超过 1 小时 `h:mm:ss`（与音乐卡的 m:ss 区分开，避免 2 小时电影显示成 125:00）。 */
export function formatWatchClock(seconds: number): string {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(sec).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export interface WatchProgressSnapshot {
    positionSeconds: number;
    durationSeconds?: number;
    /** 0–100；无有效时长时为 null（隐藏进度条轨道） */
    percent: number | null;
    timeText: string;
}

/** 计算当前展示进度：暂停时不补秒；播放中按 Date.now() - updatedAt 本地补秒并封顶 durationSeconds。 */
export function watchProgressSnapshot(data: NowWatchingData, nowMs: number = Date.now()): WatchProgressSnapshot {
    const duration = data.durationSeconds && Number.isFinite(data.durationSeconds) && data.durationSeconds > 0 ? data.durationSeconds : undefined;
    // 有总时长时直接由 duration 封顶；无总时长时补秒最多 15 分钟，防时钟异常导致时间码暴涨
    const maxDelta = duration !== undefined ? Number.POSITIVE_INFINITY : 900;
    const deltaSec = data.paused ? 0 : Math.min(maxDelta, Math.max(0, (nowMs - data.updatedAt) / 1000));
    const rawPos = Math.max(0, data.positionSeconds) + deltaSec;
    const position = duration !== undefined ? Math.min(duration, rawPos) : rawPos;
    const percent = duration !== undefined ? Math.min(100, Math.max(0, Math.round((position / duration) * 100))) : null;
    const timeText = duration !== undefined ? `${formatWatchClock(position)} / ${formatWatchClock(duration)}` : `已看 ${formatWatchClock(position)}`;
    return { positionSeconds: position, durationSeconds: duration, percent, timeText };
}

export function watchSubLine(data: NowWatchingData): string {
    if (data.type === 'Episode') {
        return [formatSeasonEpisode(data.season, data.episode), data.episodeTitle].filter(Boolean).join(' · ') || '剧集';
    }
    return '电影';
}
