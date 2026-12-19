/**
 * 漫游画布的动态照片 hover 延迟自动播放。
 *
 * 约束：
 * - 全局只复用一个 `<video>`，首次真正播放时才创建（`preload="none"`），
 *   未 hover 到动态照片时不联网、不建定时器、不预加载清单；
 * - 指针在带视频的缩略图上停留 `HOVER_VIDEO_DELAY_MS` 后才调用
 *   `preparePhotoVideo`（复用灯箱的解析与 LRU 缓存），提前移走直接取消；
 * - 视频静音、不循环（每次 hover 只播一次）、无控件、`pointer-events: none`，按相机投影覆盖在
 *   对应实例矩形上，不拦截点击；
 * - 同一时刻最多一个视频，离开 / 切换 / 暂停 / 降级 / 销毁时统一
 *   `pause()` + 清 `src` + `load()`；解码或解析失败记住该照片，静默回退封面。
 */
import type { FrameState } from '../../vendor/photo-canvas';
import type { PhotoItem } from '../../photos/types';
import { preparePhotoVideo } from '../lightbox/video-source';
import { LIVE_PREVIEW_MIN_SCALE, type LiveBadgePlaybackState } from './live-badges';

/** hover intent 延迟（毫秒），在需求约定的 300–500ms 之间 */
export const HOVER_VIDEO_DELAY_MS = 350;
const POSITION_STEP = 0.5;

const quantize = (value: number): number => Math.round(value / POSITION_STEP) * POSITION_STEP;

/**
 * 是否允许自动播放：只尊重 prefers-reduced-motion。
 *
 * 是否真的发生了鼠标 hover 由输入层保证（只有 pointerType === 'mouse' 才回调
 * hover），因此不再用 `(hover: hover) and (pointer: fine)` 媒体查询拦截：
 * 带触摸屏的笔记本 / 某些浏览器会把主指针报成 coarse 或 hover:none，导致
 * 鼠标悬停被误判为不支持而完全不播放。
 */
export function videoCanAutoPlay(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    try {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    } catch {
        // matchMedia 在旧环境里可能抛错，按可用处理
    }
    return true;
}

export interface LiveVideoOptions {
    /** 视频覆盖层容器（与角标层一样不拦截指针） */
    layer: HTMLElement;
    /** 按 id 取当前清单里的照片（清单变化后拿到的是新对象） */
    getPhoto: (photoId: string) => PhotoItem | undefined;
    /** 通知角标层当前照片的 hover 预览状态；state 为 null 表示清除。 */
    onPlaybackState?: (photoId: string | null, state: LiveBadgePlaybackState | null) => void;
}

export interface LiveVideoController {
    /** 清单变化：停止当前播放与待播定时器。 */
    setPhotos: () => void;
    /** 引擎 hover 回调：传入照片 id 与实例 key，null 表示离开所有缩略图。 */
    hover: (photoId: string | null, instanceKey: string | null) => void;
    /** 每帧同步覆盖位置；无播放时只记录当前帧引用，不产生分配。 */
    position: (frame: FrameState) => void;
    /** 灯箱打开 / 画布隐藏 / 降级时调用：取消定时器并释放视频。 */
    pause: () => void;
    /** 当前是否已有视频进入播放流程（含准备中），用于测试与编排。 */
    activePhotoId: () => string | null;
    destroy: () => void;
}

type Target = { photoId: string; key: string };
type Active = Target & { token: number };

export function createLiveVideo(options: LiveVideoOptions): LiveVideoController {
    const { layer, getPhoto, onPlaybackState } = options;
    const failedIds = new Set<string>();
    let video: HTMLVideoElement | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let hoverTarget: Target | null = null;
    let active: Active | null = null;
    let token = 0;
    let destroyed = false;
    let lastFrame: FrameState | null = null;
    let rectX = NaN;
    let rectY = NaN;
    let rectW = NaN;
    let rectH = NaN;
    let badgePhotoId: string | null = null;
    let badgeState: LiveBadgePlaybackState | null = null;

    /** 只在状态切换时通知角标层，修改对应节点的 class（不逐帧调用）。 */
    const setBadgeState = (photoId: string, state: LiveBadgePlaybackState) => {
        if (badgePhotoId === photoId && badgeState === state) return;
        if (badgePhotoId && badgePhotoId !== photoId) {
            onPlaybackState?.(badgePhotoId, null);
        }
        badgePhotoId = photoId;
        badgeState = state;
        onPlaybackState?.(photoId, state);
    };

    const clearBadgeState = () => {
        if (!badgePhotoId) return;
        onPlaybackState?.(badgePhotoId, null);
        badgePhotoId = null;
        badgeState = null;
    };

    const cancelTimer = () => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };

    const ensureVideo = (): HTMLVideoElement => {
        if (video) return video;
        const el = document.createElement('video');
        el.className = 'canvas-live-video';
        el.muted = true;
        el.defaultMuted = true;
        el.loop = false;
        el.playsInline = true;
        el.controls = false;
        el.preload = 'none';
        el.setAttribute('muted', '');
        el.setAttribute('playsinline', '');
        el.setAttribute('preload', 'none');
        el.setAttribute('aria-hidden', 'true');
        el.setAttribute('tabindex', '-1');
        el.style.pointerEvents = 'none';
        el.hidden = true;
        el.addEventListener('error', () => {
            if (destroyed || !active) return;
            failedIds.add(active.photoId);
            release();
        });
        el.addEventListener('ended', () => {
            if (destroyed || !active) return;
            release();
        });
        layer.appendChild(el);
        video = el;
        return el;
    };

    const release = () => {
        token += 1;
        active = null;
        clearBadgeState();
        rectX = NaN;
        rectY = NaN;
        rectW = NaN;
        rectH = NaN;
        if (!video) return;
        video.hidden = true;
        try {
            if (typeof video.pause === 'function') video.pause();
        } catch {
            // ignore
        }
        video.removeAttribute('src');
        try {
            if (typeof video.load === 'function') video.load();
        } catch {
            // ignore
        }
        delete video.dataset.photoId;
    };

    const stop = () => {
        cancelTimer();
        hoverTarget = null;
        release();
    };

    /** 把视频对齐到目标实例矩形；实例消失 / 不可见 / 淡出时返回 false。 */
    const place = (frame: FrameState, target: Active, el: HTMLVideoElement): boolean => {
        const { camera, viewport } = frame;
        const scale = camera.scale;
        const offsetX = viewport.width / 2 - camera.x * scale;
        const offsetY = viewport.height / 2 - camera.y * scale;
        for (const instance of frame.instances) {
            if (instance.key !== target.key || instance.id !== target.photoId) continue;
            if (instance.alpha < 0.2) return false;
            const width = instance.w * scale;
            const height = instance.h * scale;
            if (width <= 0 || height <= 0) return false;
            const sx = instance.x * scale + offsetX;
            const sy = instance.y * scale + offsetY;
            if (sx + width < 0 || sx > viewport.width || sy + height < 0 || sy > viewport.height) return false;
            const x = quantize(sx);
            const y = quantize(sy);
            const w = quantize(width);
            const h = quantize(height);
            if (x !== rectX || y !== rectY || w !== rectW || h !== rectH) {
                rectX = x;
                rectY = y;
                rectW = w;
                rectH = h;
                el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
                el.style.width = `${w}px`;
                el.style.height = `${h}px`;
            }
            return true;
        }
        return false;
    };

    const start = async (target: Target) => {
        const photo = getPhoto(target.photoId);
        if (!photo?.video || failedIds.has(target.photoId) || !videoCanAutoPlay()) return;
        if (destroyed || hoverTarget !== target) return;
        const myToken = ++token;
        active = { photoId: target.photoId, key: target.key, token: myToken };
        setBadgeState(target.photoId, 'loading');
        try {
            const prepared = await preparePhotoVideo(photo);
            if (destroyed || !active || active.token !== myToken || hoverTarget !== target) return;
            const el = ensureVideo();
            el.dataset.photoId = photo.id;
            el.setAttribute('src', prepared.url);
            el.src = prepared.url;
            if (lastFrame && !place(lastFrame, active, el)) {
                release();
                return;
            }
            el.hidden = false;
            try {
                el.currentTime = 0;
            } catch {
                // ignore
            }
            const playing = typeof el.play === 'function' ? el.play() : undefined;
            if (playing && typeof playing.then === 'function') await playing;
            if (destroyed || !active || active.token !== myToken || hoverTarget !== target) return;
            setBadgeState(target.photoId, 'playing');
        } catch {
            // 解析或解码失败：静默回退封面，记住失败避免同类反复重试
            if (!destroyed && active && active.token === myToken) {
                failedIds.add(target.photoId);
                release();
            }
        }
    };

    const hover = (photoId: string | null, instanceKey: string | null) => {
        if (destroyed) return;
        const next = photoId && instanceKey ? { photoId, key: instanceKey } : null;
        // 缩放比例过小：实况预览关闭，不排队也不播放
        if (next && lastFrame && lastFrame.camera.scale < LIVE_PREVIEW_MIN_SCALE) {
            if (hoverTarget || timer !== null || active) stop();
            return;
        }
        if (
            next &&
            hoverTarget &&
            hoverTarget.photoId === next.photoId &&
            hoverTarget.key === next.key
        ) {
            return;
        }
        cancelTimer();
        if (active) release();
        hoverTarget = next;
        if (!next) return;
        const photo = getPhoto(next.photoId);
        if (!photo?.video || failedIds.has(next.photoId) || !videoCanAutoPlay()) return;
        const target = next;
        timer = setTimeout(() => {
            timer = null;
            if (destroyed || hoverTarget !== target) return;
            void start(target);
        }, HOVER_VIDEO_DELAY_MS);
    };

    const position = (frame: FrameState) => {
        lastFrame = frame;
        // 缩放到阈值以下：停止待播定时器并释放正在播放的视频
        if (frame.camera.scale < LIVE_PREVIEW_MIN_SCALE) {
            if (active || timer !== null || hoverTarget) stop();
            return;
        }
        if (!active || !video || video.hidden) return;
        if (!place(frame, active, video)) release();
    };

    return {
        setPhotos: () => {
            stop();
            lastFrame = null;
        },
        hover,
        position,
        pause: stop,
        activePhotoId: () => (active ? active.photoId : null),
        destroy: () => {
            if (destroyed) return;
            stop();
            destroyed = true;
            failedIds.clear();
            video?.remove();
            video = null;
            lastFrame = null;
        }
    };
}
