/**
 * 站点 brand 的听歌状态：轮询 ListenBrainz playing-now，
 * 在播时给 <html> 加 brand-listening（切换为 4 种不同彩色音符向左舒缓循环前进），
 * 悬停弹出带箭头与放大模糊封面背景的博主在听浮卡。
 * 只读公开接口，不需要 API Key；页面切换时停止轮询并中止请求。
 */
import type { Instance } from 'tippy.js';
import { createScopedTippyPool } from './tippy';
import {
    buildBrandListenCard,
    buildBrandListenEmptyCard,
    updateBrandListenProgress,
    updateBrandListenShape,
    type MusicTipData
} from './music-player';

const POLL_MS = 15000;
// 上游偶发长时间无响应：单次请求最多等 8s，超时即中止并沿用上一首状态。
const REQUEST_TIMEOUT_MS = 8000;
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

/** 没有 MBID 时用 iTunes 公开搜索补在播封面（支持跨域；查不到就沿用渐变兜底）。 */
async function lookupClientCover(title: string, artist: string, signal: AbortSignal): Promise<string> {
    const key = `${artist}\u0000${title}`;
    const cached = coverCache.get(key);
    if (cached) return cached;
    if (coverPending.has(key)) return '';
    coverPending.add(key);
    try {
        const term = encodeURIComponent(`${artist.split(/\s*\/\s*/)[0] || artist} ${title}`);
        const res = await fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=5&country=US`, {
            headers: { Accept: 'application/json' },
            signal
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
        coverCache.set(key, url);
        return url;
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
 * 计算听歌浮卡的 Popper offset（相对 `bottom-start` 基准点徽标左沿的横向偏移）与箭头 X。
 * 图标仍隐藏（width=0，如未在播 display:none）时返回安全兜底 [0, 2]，绝不把 brandLeft 当成偏移。
 */
export function computeBrandListenAlign(input: BrandListenAlignInput): {
    offset: [number, number];
    arrowX: number;
} {
    if (
        !Number.isFinite(input.viewportWidth) ||
        input.viewportWidth <= 0 ||
        !Number.isFinite(input.iconWidth) ||
        input.iconWidth <= 0
    ) {
        return { offset: [0, 2], arrowX: 143 };
    }
    const cardWidth =
        input.cardWidth && Number.isFinite(input.cardWidth) && input.cardWidth > 0
            ? Math.min(input.cardWidth, input.viewportWidth * 0.92)
            : Math.min(286, input.viewportWidth * 0.92);
    const desiredLeft =
        input.brandLeft !== null && Number.isFinite(input.brandLeft) ? input.brandLeft : input.iconLeft;
    const maxLeft = Math.max(12, input.viewportWidth - cardWidth - 12);
    const targetLeft = Math.min(Math.max(12, desiredLeft), Math.max(12, maxLeft));
    const arrowCenter = input.iconLeft + input.iconWidth / 2;
    const arrowX = Math.min(Math.max(22, arrowCenter - targetLeft), cardWidth - 22);
    return { offset: [targetLeft - input.iconLeft, 2], arrowX };
}

function applyBrandListenCardArrow(card: HTMLElement, icon: HTMLElement): void {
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

export { applyBrandListenCardArrow as applyBrandCardArrow };

// 供「正在看」浮卡的「也在听 XXX」行与徽标互斥共享当前听歌快照，避免重复请求 ListenBrainz。
let currentListenSnapshot: MusicTipData | null = null;
let activeListenPool: { instances: () => Instance[] } | null = null;
const listenSnapshotListeners = new Set<() => void>();

export function getBrandListenTrack(): MusicTipData | null {
    return currentListenSnapshot;
}

export function subscribeBrandListenTrack(listener: () => void): () => void {
    listenSnapshotListeners.add(listener);
    return () => {
        listenSnapshotListeners.delete(listener);
    };
}

/** 观影态接管单槽位时立即收起已展开的听歌浮卡，避免两个浮层叠在同一位置。 */
export function hideBrandListenTooltips(): void {
    if (!activeListenPool) return;
    activeListenPool.instances().forEach((inst) => {
        if (inst.state.isVisible) inst.hide?.();
    });
}

export function initBrandListen(): (() => void) | void {
    const icons = Array.from(document.querySelectorAll<HTMLElement>('[data-brand-listen]'));
    if (!icons.length) return;

    const cached = readCache();
    const state: { track: MusicTipData | null; startedAt: number; arrowX: number } = cached
        ? { track: cached.track, startedAt: cached.startedAt, arrowX: 0 }
        : { track: null, startedAt: 0, arrowX: 0 };
    const pool = createScopedTippyPool();
    const activeCards = new WeakMap<Instance, HTMLElement>();
    let currentKey = '';

    const renderInto = (inst: Instance) => {
        if (!state.track) {
            const emptyCard = buildBrandListenEmptyCard({ arrowX: state.arrowX });
            activeCards.delete(inst);
            inst.setContent(emptyCard);
            updateBrandListenShape(emptyCard);
            return emptyCard;
        }
        const elapsed = Math.max(0, (Date.now() - state.startedAt) / 1000);
        const card = buildBrandListenCard({ ...state.track, elapsed }, { arrowX: state.arrowX });
        activeCards.set(inst, card);
        inst.setContent(card);
        updateBrandListenShape(card);
        return card;
    };

    const sync = () => {
        const playing = Boolean(state.track);
        document.documentElement.classList.toggle(ROOT_CLASS, playing);
        if (currentListenSnapshot !== state.track) {
            currentListenSnapshot = state.track;
            listenSnapshotListeners.forEach((listener) => listener());
        }
        // 正在看优先级高于正在听：根类 brand-watching 存在时隐藏可能正展开着的听歌浮卡。
        const watching = document.documentElement.classList?.contains?.('brand-watching');
        if (watching) hideBrandListenTooltips();
        icons.forEach((icon) => {
            icon.setAttribute(
                'aria-label',
                playing ? `1900 此刻正在听 ${state.track!.artist} - ${state.track!.title}，查看音乐时间线` : '查看音乐时间线'
            );
        });
    };

    icons.forEach((icon) => {
        if (icon.dataset.brandListenBound === '1') return;
        icon.dataset.brandListenBound = '1';
        // 使用独立作用域池，不走 createTippy 的共享上限池：长列表页面（如首页 4298 条）
        // 会创建大量 tippy，共享池超 80 个时会回收最早的实例，把常驻的 brand 徽标销毁，
        // 导致除音乐分类页外悬停都不弹浮卡。生命周期由下方 cleanup 负责。
        // 卡片整体向左对齐站点 brand 左沿（箭头仍指向徽标中心，落在卡片偏右处），
        // 不再从徽标左侧起贴着右半屏展开；小屏时钳制在视口左右 12px 内。
        // 必须作为 Popper 动态回调传入：冷首屏无缓存时音符 display:none（rect 全 0），
        // 每次定位/刷新都读取当下实时 rect，避免把隐藏期的 brandLeft 固化为偏移。
        const alignOffset = (popperWidth?: number): [number, number] => {
            if (
                typeof document.querySelector !== 'function' ||
                typeof icon.getBoundingClientRect !== 'function' ||
                typeof window === 'undefined' ||
                !Number.isFinite(window.innerWidth)
            ) {
                state.arrowX = 143;
                return [0, 2];
            }
            const brandRect = document.querySelector('.book-brand')?.getBoundingClientRect();
            const refRect = icon.getBoundingClientRect();
            const result = computeBrandListenAlign({
                iconLeft: refRect.left,
                iconWidth: refRect.width,
                brandLeft: brandRect ? brandRect.left : null,
                viewportWidth: window.innerWidth,
                cardWidth: popperWidth
            });
            state.arrowX = result.arrowX;
            return result.offset;
        };
        pool.createOne(icon, {
            theme: 'brand-listen',
            placement: 'bottom-start',
            // 箭头由卡片自身的 SVG 裁切路径绘制，与模糊封面共享同一形状与背景层
            arrow: false,
            maxWidth: 'min(18.5rem, 92vw)',
            interactive: false,
            appendTo: () => document.body,
            offset: ({ popper }) => alignOffset(popper?.width),
            delay: [100, 40],
            content: () => {
                if (!state.track) return buildBrandListenEmptyCard({ arrowX: state.arrowX });
                const elapsed = Math.max(0, (Date.now() - state.startedAt) / 1000);
                return buildBrandListenCard({ ...state.track, elapsed }, { arrowX: state.arrowX });
            },
            onShow: (inst) => {
                const card = renderInto(inst);
                // 内容挂载后主动触发一次 Popper 更新（重算动态 offset 与位置），完成后再对齐箭头。
                const settle = () => {
                    if (!inst.state.isDestroyed) applyBrandListenCardArrow(card, icon);
                };
                const updated = inst.popperInstance?.update();
                if (updated && typeof updated.then === 'function') updated.then(settle).catch(() => {});
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(settle);
                else settle();
            }
        });
    });

    // 先用上一次在播状态立即渲染，页面跳转后不会先闪回 check 图标
    if (state.track) {
        currentKey = `${state.track.title}\u0000${state.track.artist}`;
    }
    activeListenPool = pool;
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
            const res = await fetch(
                `https://api.listenbrainz.org/1/user/${encodeURIComponent(user)}/playing-now?_=${Date.now()}`,
                {
                    headers: { Accept: 'application/json' },
                    cache: 'no-store',
                    signal: requestController.signal
                }
            );
            if (!res.ok) return;
            const json = await res.json();
            const track = mapPlaying(json);
            const key = track ? `${track.title}\u0000${track.artist}` : '';
            if (key !== currentKey) {
                currentKey = key;
                state.startedAt = state.track && state.track.title + '\u0000' + state.track.artist === key ? state.startedAt : Date.now();
            }
            state.track = track;
            writeCache(track, state.startedAt);
            sync();
            pool.instances().forEach((inst) => {
                if (!inst.state.isVisible) return;
                const card = renderInto(inst);
                inst.popperInstance?.update().then(() => {
                    if (!inst.state.isDestroyed) applyBrandListenCardArrow(card, icon);
                }).catch(() => {});
            });
            if (track && !track.cover && key) {
                const pendingKey = key;
                void lookupClientCover(track.title, track.artist, controller.signal).then((cover) => {
                    if (!cover || currentKey !== pendingKey || !state.track) return;
                    state.track = { ...state.track, cover };
                    writeCache(state.track, state.startedAt);
                    pool.instances().forEach((inst) => {
                        if (inst.state.isVisible) renderInto(inst);
                    });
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
    const progressTimer = window.setInterval(() => {
        pool.instances().forEach((inst) => {
            if (!inst.state.isVisible || !state.track) return;
            const card = activeCards.get(inst);
            const elapsed = Math.max(0, (Date.now() - state.startedAt) / 1000);
            if (card) updateBrandListenProgress(card, elapsed, state.track.duration || 210);
            else renderInto(inst);
        });
    }, 1000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('online', tick);
    window.addEventListener('pageshow', tick);

    return () => {
        controller.abort();
        window.clearInterval(timer);
        window.clearInterval(progressTimer);
        document.removeEventListener('visibilitychange', tick);
        window.removeEventListener('focus', tick);
        window.removeEventListener('online', tick);
        window.removeEventListener('pageshow', tick);
        if (activeListenPool === pool) activeListenPool = null;
        pool.destroy();
        icons.forEach((icon) => {
            delete icon.dataset.brandListenBound;
        });
    };
}
