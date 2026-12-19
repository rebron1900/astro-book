/**
 * 漫游画布的「实况」角标层（DOM 覆盖层，随相机同步位置）。
 *
 * 引擎负责把缩略图纹理画进 WebGL 画布，DOM 层按每帧的实例矩形给带
 * `video` 的照片（Live Photo 与 Motion Photo）在左上角贴一枚轻量角标。
 * 约定：
 * - 角标永远 `pointer-events: none` 且 `aria-hidden`，不拦截点击进灯箱；
 * - 只遍历「有视频」的照片实例（通常个位数），纯平移也只写角标自身
 *   `transform`，不触发整层布局；
 * - 屏幕尺寸过小时收缩为圆点，再小则隐藏，避免小缩略图上角标盖住画面；
 * - 降级网格使用同一套角标 DOM 结构与样式，位置由 CSS 固定在卡片左上角。
 */
import type { FrameState } from '../../vendor/photo-canvas';
import type { PhotoItem } from '../../photos/types';
import { LIVE_PHOTO_ICON_PATH, LIVE_PHOTO_ICON_VIEWBOX } from '../../photos/live-icon';

/** 角标与缩略图左上角的内边距（屏幕 px） */
export const LIVE_BADGE_INSET = 4;
/** 缩略图窄于该宽度（屏幕 px）时只留圆点 */
export const LIVE_BADGE_DOT_ONLY_WIDTH = 52;
/** 缩略图窄/矮于该尺寸（屏幕 px）时隐藏角标 */
export const LIVE_BADGE_MIN_SIZE = 16;
/** 坐标量化步长（屏幕 px），与分组标题层一致，避免亚像素抖动 */
export const LIVE_BADGE_POSITION_STEP = 0.5;
/**
 * 漫游模式启用实况预览的最小相机缩放比例（与缩放 HUD 的百分比同口径）。
 * 低于该比例时隐藏左上角实况角标，也不触发 hover 自动播放，避免小缩略图上
 * 角标盖住画面、视频解码与合成浪费。
 */
export const LIVE_PREVIEW_MIN_SCALE = 0.5;

/** hover 预览状态：与灯箱实况按钮的 class 同名，样式复用同一套脉冲/高亮。 */
export type LiveBadgePlaybackState = 'loading' | 'playing';

const quantize = (value: number, step = LIVE_BADGE_POSITION_STEP) => Math.round(value / step) * step;

export const photoHasVideo = (photo: Pick<PhotoItem, 'video'> | null | undefined): boolean => Boolean(photo?.video);

/** 与灯箱同款的 MingCute live-photo 图标（24×24，纯色填充）。 */
function createLiveIcon(): SVGSVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'canvas-live-icon');
    svg.setAttribute('viewBox', LIVE_PHOTO_ICON_VIEWBOX);
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', LIVE_PHOTO_ICON_PATH);
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('stroke', 'none');
    svg.append(path);
    return svg;
}

/** 创建一枚角标节点（漫游覆盖层与降级网格共用视觉结构：原项目实况图标 + 「实况」文字）。 */
export function createLiveBadgeElement(className = 'canvas-live-badge'): HTMLSpanElement {
    const badge = document.createElement('span');
    badge.className = className;
    badge.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.className = 'canvas-live-badge-text';
    text.textContent = '实况';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'canvas-live-icon-wrap';
    iconWrap.append(createLiveIcon());
    badge.append(iconWrap, text);
    return badge;
}

export interface LiveBadgesOptions {
    layer: HTMLElement | null;
}

export interface LiveBadgesController {
    /** 清单变化时更新带视频照片集合（清掉旧节点，下一帧重建）。 */
    setPhotos: (photos: PhotoItem[]) => void;
    /** 每帧按相机更新可见角标位置与显示档位。 */
    position: (frame: FrameState) => void;
    /**
     * 更新某张照片全部同名角标的 hover 预览状态；state 为 null 时清除。
     * 只改对应节点的 class，O(角标数)，不在逐帧路径上调用。
     */
    setPlaybackState: (photoId: string | null, state: LiveBadgePlaybackState | null) => void;
    /** 移除全部角标（降级、销毁时调用）。 */
    clear: () => void;
    count: () => number;
    destroy: () => void;
}

type BadgeEntry = {
    el: HTMLSpanElement;
    photoId: string;
    x: number;
    y: number;
    mode: 'full' | 'dot';
    /** 本轮 position 的序号，用来替代每帧新建的 seen Set */
    pass: number;
    /** 上次写入的缩放（为 NaN 时强制重写） */
    scale: number;
};

export function createLiveBadges(options: LiveBadgesOptions): LiveBadgesController {
    const { layer } = options;
    let videoIds = new Set<string>();
    const entries = new Map<string, BadgeEntry>();
    let pass = 0;
    let lastCameraVersion: number | null = null;
    let lastFrameVersion: number | null = null;
    const playbackById = new Map<string, LiveBadgePlaybackState>();

    const applyPlaybackState = (el: HTMLElement, state: LiveBadgePlaybackState | null) => {
        const loading = state === 'loading';
        const playing = state === 'playing';
        if (el.classList.contains('is-loading') !== loading) el.classList.toggle('is-loading', loading);
        if (el.classList.contains('is-playing') !== playing) el.classList.toggle('is-playing', playing);
    };

    const clear = () => {
        for (const entry of entries.values()) entry.el.remove();
        entries.clear();
        playbackById.clear();
    };
    const invalidate = () => {
        lastCameraVersion = null;
        lastFrameVersion = null;
    };

    return {
        setPhotos: (photos) => {
            const next = new Set<string>();
            for (const photo of photos) {
                if (photoHasVideo(photo)) next.add(photo.id);
            }
            videoIds = next;
            clear();
            invalidate();
        },
        position: (frame) => {
            if (!layer) return;
            if (videoIds.size === 0) {
                if (entries.size > 0) clear();
                invalidate();
                return;
            }
            // 缩放比例过小：实况预览关闭，不挂角标
            if (frame.camera.scale < LIVE_PREVIEW_MIN_SCALE) {
                if (entries.size > 0) clear();
                invalidate();
                return;
            }
            // 相机与实例都没变化时直接跳过（版本号缺省时按每次都算脏，兼容测试/旧帧）
            const cameraVersion = frame.cameraVersion;
            const version = frame.version;
            const tracked =
                typeof cameraVersion === 'number' && typeof version === 'number';
            if (
                tracked &&
                cameraVersion === lastCameraVersion &&
                version === lastFrameVersion
            ) {
                return;
            }
            if (tracked) {
                lastCameraVersion = cameraVersion;
                lastFrameVersion = version;
            }
            pass += 1;
            const { camera, viewport } = frame;
            const scale = camera.scale;
            const offsetX = viewport.width / 2 - camera.x * scale;
            const offsetY = viewport.height / 2 - camera.y * scale;
            for (const instance of frame.instances) {
                if (!videoIds.has(instance.id)) continue;
                // 排列过渡 / 胶片过渡中的淡出副本不挂角标
                if (instance.alpha < 0.2) continue;
                const width = instance.w * scale;
                const height = instance.h * scale;
                if (width < LIVE_BADGE_MIN_SIZE || height < LIVE_BADGE_MIN_SIZE) continue;
                const sx = instance.x * scale + offsetX;
                const sy = instance.y * scale + offsetY;
                if (sx + width < 0 || sx > viewport.width || sy + height < 0 || sy > viewport.height) continue;

                let entry = entries.get(instance.key);
                if (!entry) {
                    const el = createLiveBadgeElement();
                    el.dataset.liveBadge = '';
                    el.dataset.photoId = instance.id;
                    el.dataset.mode = 'full';
                    const playbackState = playbackById.get(instance.id) ?? null;
                    if (playbackState) applyPlaybackState(el, playbackState);
                    layer.appendChild(el);
                    entry = { el, photoId: instance.id, x: NaN, y: NaN, mode: 'full', pass, scale: NaN };
                    entries.set(instance.key, entry);
                } else {
                    entry.pass = pass;
                }
                if (entry.photoId !== instance.id) {
                    entry.photoId = instance.id;
                    entry.el.dataset.photoId = instance.id;
                    applyPlaybackState(entry.el, playbackById.get(instance.id) ?? null);
                }

                const mode = width < LIVE_BADGE_DOT_ONLY_WIDTH ? 'dot' : 'full';
                if (mode !== entry.mode) {
                    entry.mode = mode;
                    entry.el.dataset.mode = mode;
                }
                const tx = quantize(sx + LIVE_BADGE_INSET);
                const ty = quantize(sy + LIVE_BADGE_INSET);
                // 角标随相机缩放：与缩略图同倍率变化，只改同一个 transform，不触发布局
                const badgeScale = Math.round(scale * 1000) / 1000;
                if (tx !== entry.x || ty !== entry.y || badgeScale !== entry.scale) {
                    entry.x = tx;
                    entry.y = ty;
                    entry.scale = badgeScale;
                    entry.el.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${badgeScale})`;
                }
            }
            for (const [key, entry] of entries) {
                if (entry.pass === pass) continue;
                entry.el.remove();
                entries.delete(key);
            }
        },
        setPlaybackState: (photoId, state) => {
            if (!photoId || !state) {
                if (photoId) playbackById.delete(photoId);
                else playbackById.clear();
                for (const entry of entries.values()) {
                    if (!photoId || entry.photoId === photoId) applyPlaybackState(entry.el, null);
                }
                return;
            }
            playbackById.set(photoId, state);
            for (const entry of entries.values()) {
                if (entry.photoId === photoId) applyPlaybackState(entry.el, state);
            }
        },
        clear,
        count: () => entries.size,
        destroy: () => {
            clear();
            invalidate();
        }
    };
}
