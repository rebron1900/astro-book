/**
 * 站点 brand 的听歌状态：轮询 ListenBrainz playing-now，在播时给 <html> 加 brand-listening，
 * 并把最新曲目快照写入 brand-status-store 供 5A 徽标与统一 Hover 单气泡消费。
 * 只读公开接口，不需要 API Key；页面切换时停止轮询并中止请求。
 */
import { updateBrandListenShape } from './music-player';
import { setBrandListenState } from './brand-status-store';
import type { MusicTipData } from './music-player';

import { isAllowedCoverUrl } from '../brand-now-watching';

const POLL_MS = 15000;
// 上游偶发长时间无响应：单次请求最多等 8s，超时即中止并沿用上一首状态。
const REQUEST_TIMEOUT_MS = 8000;
// less 封面中转单独限时 6s，避免慢响应无限挂起。
const COVER_HUB_TIMEOUT_MS = 6000;
export const COVER_MUSIC_API = 'https://less.190102.xyz:4433/api/astro-sync-hub/cover/music';
const MBID_RE = /^[0-9a-fA-F-]{36}$/;

const CLIENT_NAMES: Record<string, string> = {
    spotify: 'Spotify',
    navidrome: 'Navidrome',
    listenbrainz: 'ListenBrainz',
    youtube: 'YouTube Music',
    ytmusic: 'YouTube Music',
    apple_music: 'Apple Music',
    applemusic: 'Apple Music',
    deezer: 'Deezer',
    plexamp: 'Plexamp',
    jellyfin: 'Jellyfin',
    feishin: 'Feishin',
    subsonic: 'Subsonic',
    musicbee: 'MusicBee',
    foobar2000: 'foobar2000',
    web_player: 'Web Player',
    webplayer: 'Web Player',
    mpd: 'MPD'
};

function hashHue(text: string): number {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(hash) % 360;
}

function mapPlaying(payload: any): MusicTipData | null {
    const listen = payload?.payload?.listens?.[0] ?? payload?.listens?.[0];
    if (!listen) return null;
    const tm = listen.track_metadata || {};
    const info = tm.additional_info || {};
    const mapping = listen.mbid_mapping || info.mbid_mapping || {};
    const title = String(tm.track_name || mapping.recording_name || '未知曲目').trim();
    const artist = String(
        tm.artist_name ||
            (Array.isArray(tm.artist_names) && tm.artist_names[0]) ||
            mapping.artist_credit_name ||
            (Array.isArray(mapping.artists) && mapping.artists[0]?.artist_credit_name) ||
            '未知艺人'
    ).trim();
    const album = String(tm.release_name || '').trim();
    let duration = Math.round((info.duration_ms || mapping.duration_ms || 0) / 1000);
    if (!duration || duration > 3600 || duration < 1) duration = 210;
    let mbid = String(mapping.caa_release_mbid || info.release_mbid || mapping.release_mbid || '');
    if (!MBID_RE.test(mbid)) mbid = '';
    const cover = mbid ? `https://wsrv.nl/?url=coverartarchive.org/release/${mbid}/front-250&w=200&h=200&fit=cover` : '';
    const client = info.submission_client ? String(info.submission_client) : 'ListenBrainz';
    return {
        title,
        artist,
        album,
        duration,
        plays: 1,
        time: '',
        src: CLIENT_NAMES[client.toLowerCase()] || client,
        cover,
        hue: hashHue(`${artist}\u0000${title}`),
        now: true,
        elapsed: 0
    };
}

const coverCache = new Map<string, string>();
const coverPending = new Set<string>();

function normalizeTitle(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFKC')
        .replace(/[\s\-_/·.,!?'"()（）\[\]【】「」《》:：;；|│]/g, '')
        .replace(/live|典藏|正式版|完整版/g, '');
}

function linkCoverSignal(callerSignal: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), COVER_HUB_TIMEOUT_MS);
    const onAbort = () => ctrl.abort();
    if (callerSignal.aborted) ctrl.abort();
    else callerSignal.addEventListener('abort', onAbort, { once: true });
    return {
        signal: ctrl.signal,
        cleanup: () => {
            clearTimeout(timer);
            callerSignal.removeEventListener('abort', onAbort);
        }
    };
}

/** 从 less /cover/music（163 单曲/专辑 → iTunes CN/TW/US）解析封面 URL，非白名单结果一律忽略。 */
async function lookupHubMusicCover(title: string, artist: string, album: string, callerSignal: AbortSignal): Promise<string> {
    const qs = new URLSearchParams({ title, artist });
    if (album) qs.set('album', album);
    const linked = linkCoverSignal(callerSignal);
    try {
        const res = await fetch(`${COVER_MUSIC_API}?${qs.toString()}`, {
            headers: { Accept: 'application/json' },
            signal: linked.signal
        });
        if (!res.ok) return '';
        const json = await res.json();
        const url = typeof json?.cover === 'string' ? json.cover : '';
        return url && isAllowedCoverUrl(url) && url.startsWith('https://') ? url : '';
    } finally {
        linked.cleanup();
    }
}

/** 无 MBID 时优先调 less /cover/music（163 → iTunes CN/TW/US），失败再回退浏览器直搜 iTunes 兜底。 */
export async function lookupClientCover(
    title: string,
    artist: string,
    album: string,
    callerSignal: AbortSignal
): Promise<string> {
    const key = `${artist}\u0000${title}\u0000${album}`;
    const cached = coverCache.get(key);
    if (cached) return cached;
    if (coverPending.has(key)) return '';
    coverPending.add(key);
    try {
        try {
            const hubCover = await lookupHubMusicCover(title, artist, album, callerSignal);
            if (hubCover) {
                coverCache.set(key, hubCover);
                return hubCover;
            }
        } catch {
            // less 接口超时 / 跨域 / 5xx 时继续走下方 iTunes 兜底（独立计时，不抢兜底预算）
        }

        const term = encodeURIComponent(`${artist.split(/\s*\/\s*/)[0] || artist} ${title}`);
        const linked = linkCoverSignal(callerSignal);
        try {
            const res = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=5&country=US`, {
                headers: { Accept: 'application/json' },
                signal: linked.signal
            });
            if (!res.ok) return '';
            const json = await res.json();
            const wanted = normalizeTitle(title);
            const match = (json?.results || []).find((item: any) => {
                const name = normalizeTitle(String(item?.trackName || ''));
                return name && wanted && (name === wanted || name.includes(wanted) || wanted.includes(name));
            });
            const artwork = String(match?.artworkUrl100 || '');
            if (!artwork) return '';
            const url = artwork.replace(/\/100x100bb\.(jpg|png|webp)$/i, '/300x300bb.$1');
            if (!isAllowedCoverUrl(url)) return '';
            coverCache.set(key, url);
            return url;
        } finally {
            linked.cleanup();
        }
    } catch {
        return '';
    } finally {
        coverPending.delete(key);
    }
}

const CACHE_KEY = 'brand-listen:last-play';
const CACHE_TTL_MS = 2 * 60 * 1000;
const ROOT_CLASS = 'brand-listening';

interface CachedListen {
    track: MusicTipData;
    startedAt: number;
    savedAt: number;
}

function readCache(): CachedListen | null {
    try {
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedListen;
        if (!parsed?.track?.title || typeof parsed.savedAt !== 'number') return null;
        if (Date.now() - parsed.savedAt > CACHE_TTL_MS) return null;
        return parsed;
    } catch {
        return null;
    }
}

function writeCache(track: MusicTipData | null, startedAt: number): void {
    try {
        if (!track) {
            sessionStorage.removeItem(CACHE_KEY);
            return;
        }
        const payload: CachedListen = { track, startedAt, savedAt: Date.now() };
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(payload));
    } catch {
        // 隐私模式等不可写场景忽略，退回每次轮询
    }
}

// ClientRouter 换页时，新文档的 <html> 在解析阶段还没有类：在交换前把缓存状态带过去，
// 避免新页面的 brand 先画成 check 再被脚本切回音乐图标。
if (typeof document !== 'undefined') {
    document.addEventListener('astro:before-swap', (event: Event) => {
        const next = (event as Event & { newDocument?: Document }).newDocument;
        next?.documentElement.classList.toggle(ROOT_CLASS, readCache() !== null);
    });
}

export interface BrandListenAlignInput {
    iconLeft: number;
    iconWidth: number;
    brandLeft: number | null;
    viewportWidth: number;
    /** 已挂载的 popper/卡片实测宽度（未知时按最大卡宽 286 估算）。 */
    cardWidth?: number;
}

/**
 * 计算统一浮卡的 Popper offset（相对 `bottom-start` 基准点徽标左沿的横向偏移）与箭头 X。
 * 图标未显现（width=0）时返回安全兜底 [0, 2]，绝不把 brandLeft 当成偏移。
 */
export function computeBrandListenAlign(input: BrandListenAlignInput): {
    offset: [number, number];
    arrowX: number;
} {
    if (!Number.isFinite(input.viewportWidth) || input.viewportWidth <= 0 || !Number.isFinite(input.iconWidth) || input.iconWidth <= 0) {
        return { offset: [0, 2], arrowX: 143 };
    }
    const cardWidth =
        input.cardWidth && Number.isFinite(input.cardWidth) && input.cardWidth > 0
            ? Math.min(input.cardWidth, input.viewportWidth * 0.92)
            : Math.min(286, input.viewportWidth * 0.92);
    const desiredLeft = input.brandLeft !== null && Number.isFinite(input.brandLeft) ? input.brandLeft : input.iconLeft;
    const maxLeft = Math.max(12, input.viewportWidth - cardWidth - 12);
    const targetLeft = Math.min(Math.max(12, desiredLeft), Math.max(12, maxLeft));
    const arrowCenter = input.iconLeft + input.iconWidth / 2;
    const arrowX = Math.min(Math.max(22, arrowCenter - targetLeft), cardWidth - 22);
    return { offset: [targetLeft - input.iconLeft, 2], arrowX };
}

export function applyBrandListenCardArrow(card: HTMLElement, icon: HTMLElement): void {
    if (typeof card.getBoundingClientRect !== 'function' || typeof icon.getBoundingClientRect !== 'function') {
        updateBrandListenShape(card);
        return;
    }
    const cardRect = card.getBoundingClientRect();
    const refRect = icon.getBoundingClientRect();
    if (cardRect.width > 0 && refRect.width > 0) {
        const ax = refRect.left + refRect.width / 2 - cardRect.left;
        card.dataset.arrowX = String(Math.min(Math.max(22, ax), cardRect.width - 22));
    }
    updateBrandListenShape(card);
}

export const applyBrandCardArrow = applyBrandListenCardArrow;

export function initBrandListen(): (() => void) | void {
    const icons = Array.from(document.querySelectorAll<HTMLElement>('[data-brand-listen]'));
    if (!icons.length) return;

    const cached = readCache();
    const state: { track: MusicTipData | null; startedAt: number } = cached
        ? { track: cached.track, startedAt: cached.startedAt }
        : { track: null, startedAt: 0 };

    const sync = () => {
        const playing = Boolean(state.track);
        document.documentElement.classList.toggle(ROOT_CLASS, playing);
        icons.forEach((icon) => {
            icon.setAttribute('aria-label', playing ? `1900 此刻正在听 ${state.track!.artist} - ${state.track!.title}，查看音乐时间线` : '查看音乐时间线');
        });
        setBrandListenState(state.track, state.startedAt);
    };

    let currentKey = state.track ? `${state.track.title}\u0000${state.track.artist}` : '';
    sync();

    let refreshing = false;
    const refresh = async (controller: AbortController) => {
        // 上一轮未结束时跳过本轮，避免请求在弱网下叠加。
        if (refreshing || controller.signal.aborted) return;
        refreshing = true;
        const icon = icons[0];
        const user = icon.dataset.lbUser || 'rebron1900';
        const requestController = new AbortController();
        const abortRequest = () => requestController.abort();
        controller.signal.addEventListener('abort', abortRequest, { once: true });
        const timeoutId = window.setTimeout(abortRequest, REQUEST_TIMEOUT_MS);
        try {
            // playing-now 是实时状态：禁用 HTTP 缓存并加时间戳，避免浏览器 / 代理返回旧曲目，
            // 否则只有刷新页面才会看到新的在播歌曲或停止状态。
            const res = await fetch(`https://api.listenbrainz.org/1/user/${encodeURIComponent(user)}/playing-now?_=${Date.now()}`, {
                headers: { Accept: 'application/json' },
                cache: 'no-store',
                signal: requestController.signal
            });
            if (!res.ok) return;
            const json = await res.json();
            const track = mapPlaying(json);
            const key = track ? `${track.title}\u0000${track.artist}` : '';
            if (key !== currentKey) {
                currentKey = key;
                state.startedAt = track ? Date.now() : 0;
            } else if (track && !state.startedAt) {
                state.startedAt = Date.now();
            }
            state.track = track;
            writeCache(track, state.startedAt);
            sync();
            if (track && !track.cover && key) {
                const pendingKey = key;
                void lookupClientCover(track.title, track.artist, track.album, controller.signal).then((cover) => {
                    if (!cover || currentKey !== pendingKey || !state.track) return;
                    state.track = { ...state.track, cover };
                    writeCache(state.track, state.startedAt);
                    sync();
                });
            }
        } catch {
            // 网络失败 / 超时保持上一次状态，不打断页面
        } finally {
            window.clearTimeout(timeoutId);
            controller.signal.removeEventListener('abort', abortRequest);
            refreshing = false;
        }
    };

    const controller = new AbortController();
    const tick = () => {
        if (document.visibilityState === 'hidden') return;
        void refresh(controller);
    };
    void refresh(controller);
    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('online', tick);
    window.addEventListener('pageshow', tick);

    return () => {
        controller.abort();
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
        window.removeEventListener('focus', tick);
        window.removeEventListener('online', tick);
        window.removeEventListener('pageshow', tick);
        setBrandListenState(null, 0);
    };
}
