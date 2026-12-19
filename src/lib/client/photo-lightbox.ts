/**
 * 沉浸照片灯箱（Afilmory 源码级布局，实现为本仓库自研 DOM/CSS）。
 *
 * 结构对齐原版：
 * - 双缓冲全屏模糊氛围背景（ThumbHash），切图交叉溶解，绝不是死黑；
 * - 主图方向性位移 + 淡入，底部 64px（移动 48px）按真实宽高比的 Filmstrip，滚轮横滚、选中居中；
 * - 顶栏右侧只留圆形毛玻璃图标按钮（复制链接 / 看原图 / 展开信息栏 / 关闭），舞台左右 hover 出现圆形切图箭头；
 * - 右侧 320px 半透明毛玻璃信息栏：Segment「信息 / 评论」+ 折叠按钮；信息按原版分组；
 * - 评论 Tab 懒加载 Artalk，每张照片独立 pageKey，切图/关闭 destroy。
 *
 * 分层：icons / dom / histogram / ambient / stage-gestures / image-loader /
 * info-panel 各自独立；本文件只负责 DOM 装配、双缓冲切图与对外接口。
 * 清理：resetPhotoLightbox() 由页面在 astro:before-swap 与 explorer 清理函数里调用。
 */
import type { PhotoItem } from '../photos/types';
import { createTippy } from './tippy';
import { createAmbient, type AmbientController } from './lightbox/ambient';
import { albumSlugOf, aspectOf, commentKey, el, thumbDataUrl } from './lightbox/dom';
import { icon } from './lightbox/icons';
import { createImageLoader, type ImageLoaderController } from './lightbox/image-loader';
import { attachSheetDrag, createComments, renderInfo, type CommentsController } from './lightbox/info-panel';
import { attachStageGestures } from './lightbox/stage-gestures';
import { bindSlidePlaceholder, syncSlidePlaceholder } from './lightbox/slide-placeholder';
import { planSlideSwap } from './lightbox/swap';
import { canCollapseSheet, resolveTabClick } from './lightbox/sheet';
import { createZoomSlider, steppedScale, type ZoomSliderController } from './photo-canvas/zoom-slider';
import { loadAllRatings, RATING_CHANGE_EVENT } from './photo-ratings';
import { clearVideoCache, preparePhotoVideo } from './lightbox/video-source';
import { createShareSheet, type ShareSheetController } from './lightbox/share-sheet';

type Layer = { el: HTMLDivElement; img: HTMLImageElement; hiImg: HTMLImageElement; video: HTMLVideoElement };

type Controls = {
    close: () => void;
    setZoom: (value: number) => void;
    resetTransform: (animate?: boolean) => void;
};

type Parts = {
    root: HTMLDivElement;
    layers: [Layer, Layer];
    frame: HTMLDivElement;
    count: HTMLElement;
    filmTrack: HTMLElement;
    infoBody: HTMLElement;
    openLink: HTMLAnchorElement;
    prevNav: HTMLButtonElement;
    nextNav: HTMLButtonElement;
    progress: HTMLDivElement;
    progressPct: HTMLSpanElement;
    progressBytes: HTMLSpanElement;
    progressTitle: HTMLSpanElement;
    liveBadge: HTMLButtonElement;
    wakeNav: () => void;
    stopNav: () => void;
    destroyTips: () => void;
    syncTabs: () => void;
    setTab: (tab: 'info' | 'comments') => void;
};

let parts: Parts | null = null;
let controls: Controls | null = null;
let activeKeydown: ((event: KeyboardEvent) => void) | null = null;
let ambient: AmbientController | null = null;
let comments: CommentsController | null = null;
let loader: ImageLoaderController | null = null;
let zoomSlider: ZoomSliderController | null = null;
let swapTimer = 0;
let shareSheet: ShareSheetController | null = null;
let lightboxAbort = new AbortController();
let photos: PhotoItem[] = [];
let index = -1;
let layerIndex = 0;
let isOpen = false;
let scale = 1;
let tx = 0;
let ty = 0;
let lastFocus: HTMLElement | null = null;
let activeTab: 'info' | 'comments' = 'info';
let albumTitles: Record<string, string> = {};
let albumSelectHandler: ((slug: string) => void) | null = null;
let tagSelectHandler: ((tag: string) => void) | null = null;
const MIN_SCALE = 1;
const MAX_SCALE = 5;
const LIGHTBOX_ZOOM_LIMITS = { min: MIN_SCALE, max: MAX_SCALE };
const SWAP_CLEANUP_MS = 230;
/** PC（信息栏常驻展开）与移动端（底部抽屉）的唯一断点，与 CSS 58.0625rem 对齐。 */
const DESKTOP_MEDIA_QUERY = '(min-width: 58.0625rem)';
const isDesktop = () => window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
const SVG_NS = 'http://www.w3.org/2000/svg';

const originalBlobCache = new Map<string, string>();

type ProgressState = { visible: boolean; percent: number | null; loaded: number; total: number };
const HIDDEN_PROGRESS: ProgressState = { visible: false, percent: null, loaded: 0, total: 0 };
// 两层进度合成：视频下载进度优先；视频结束后若原图仍在加载则恢复原图进度。
let imageProgress: ProgressState = HIDDEN_PROGRESS;
let videoProgress: ProgressState = HIDDEN_PROGRESS;

// 动态照片播放状态（视频层挂在当前 slide 层里，切图/关闭立即复位）
let videoToken = 0;
let videoPlaying = false;
let videoLoading = false;
let activeVideoId = '';
const videoUnavailable = new Set<string>();

function cacheOriginalUrl(id: string, url: string): void {
    if (originalBlobCache.has(id)) {
        originalBlobCache.delete(id);
    }
    originalBlobCache.set(id, url);
    if (originalBlobCache.size > 8) {
        const oldestKey = originalBlobCache.keys().next().value;
        if (oldestKey) {
            const oldestUrl = originalBlobCache.get(oldestKey);
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            originalBlobCache.delete(oldestKey);
        }
    }
}

function clearLayerImg(layer: Layer): void {
    layer.img.alt = '';
    layer.img.classList.remove('is-thumb');
    layer.img.removeAttribute('src');
    layer.hiImg.alt = '';
    layer.hiImg.hidden = true;
    layer.hiImg.classList.remove('is-ready');
    layer.hiImg.removeAttribute('src');
    const video = layer.video;
    try {
        video.pause();
    } catch {
        // ignore
    }
    video.classList.remove('is-playing');
    video.hidden = true;
    video.removeAttribute('src');
    delete video.dataset.photoId;
}

function clearVideoLayers(): void {
    videoToken += 1;
    videoLoading = false;
    videoPlaying = false;
    activeVideoId = '';
    for (const layer of parts?.layers ?? []) {
        const video = layer.video;
        try {
            video.pause();
        } catch {
            // ignore
        }
        try {
            video.currentTime = 0;
        } catch {
            // ignore
        }
        video.classList.remove('is-playing');
        video.hidden = true;
        video.removeAttribute('src');
        delete video.dataset.photoId;
    }
    parts?.liveBadge?.classList.remove('is-loading', 'is-playing');
    parts?.root?.classList.remove('is-live-playing');
    setVideoProgress(false);
}

function stopVideo(): void {
    videoToken += 1;
    videoLoading = false;
    videoPlaying = false;
    for (const layer of parts?.layers ?? []) {
        const video = layer.video;
        try {
            video.pause();
        } catch {
            // ignore
        }
        try {
            video.currentTime = 0;
        } catch {
            // ignore
        }
        video.classList.remove('is-playing');
    }
    parts?.liveBadge?.classList.remove('is-loading', 'is-playing');
    parts?.liveBadge?.setAttribute('aria-pressed', 'false');
    parts?.root?.classList.remove('is-live-playing');
    setVideoProgress(false);
}

function syncLiveBadge(): void {
    const badge = parts?.liveBadge;
    if (!badge) return;
    const photo = photos[index];
    const available = Boolean(photo?.video) && !videoUnavailable.has(photo.id);
    badge.hidden = !available;
    badge.classList.remove('is-loading', 'is-playing');
    badge.setAttribute('aria-pressed', 'false');
}

async function playVideo(): Promise<void> {
    if (!parts) return;
    const photo = photos[index];
    if (!photo?.video || videoUnavailable.has(photo.id)) return;
    const layer = parts.layers[layerIndex];
    const video = layer?.video;
    if (!video) return;
    if (videoPlaying && activeVideoId === photo.id) return;
    // 加载中重复点击/长按不重复发起请求，避免进度重置与并发下载
    if (videoLoading) return;
    const token = ++videoToken;
    videoLoading = true;
    parts.liveBadge?.classList.add('is-loading');
    // 视频加载期间复用右下角进度卡；下载字节由 preparePhotoVideo 流式上报
    setVideoProgress(true, null);
    try {
        const prepared = await preparePhotoVideo(photo, {
            onProgress: (loaded, total) => {
                if (token !== videoToken || photos[index]?.id !== photo.id) return;
                const percent = total && total > 0 ? (loaded / total) * 100 : null;
                setVideoProgress(true, percent, loaded, total ?? 0);
            }
        });
        if (token !== videoToken || photos[index]?.id !== photo.id || !parts) return;
        // 字节就绪后进入 play() 等待缓冲期：保持不确定态直到出画或失败
        setVideoProgress(true, null);
        if (video.dataset.photoId !== photo.id || video.src !== prepared.url) {
            video.dataset.photoId = photo.id;
            video.hidden = false;
            video.src = prepared.url;
        }
        try {
            video.currentTime = 0;
        } catch {
            // ignore
        }
        await video.play();
        if (token !== videoToken) {
            video.pause();
            return;
        }
        // 浏览器能读出时长但没有可解码的视频轨（如 Chrome 遇到 HEVC）时 videoWidth=0：
        // 按「播不了」处理，保持静图、隐藏实况入口，不让空视频层盖住照片。
        if (!video.videoWidth || !video.videoHeight) {
            throw new Error('video_no_decodable_track');
        }
        videoPlaying = true;
        activeVideoId = photo.id;
        video.classList.add('is-playing');
        parts.root.classList.add('is-live-playing');
        parts.liveBadge?.classList.add('is-playing');
        parts.liveBadge?.setAttribute('aria-pressed', 'true');
    } catch {
        // 视频解不了（如 HEVC）或提取失败：静图照常，不报错，隐藏实况入口
        if (token === videoToken) {
            videoUnavailable.add(photo.id);
            stopVideo();
            syncLiveBadge();
        }
    } finally {
        if (token === videoToken) {
            videoLoading = false;
            parts?.liveBadge?.classList.remove('is-loading');
            setVideoProgress(false);
        }
    }
}

function renderProgress(): void {
    if (!parts) return;
    const state = videoProgress.visible ? videoProgress : imageProgress;
    parts.progress.hidden = !state.visible;
    if (!state.visible) {
        parts.progressPct.hidden = true;
        parts.progressBytes.hidden = true;
        return;
    }
    parts.progressTitle.textContent = '加载中';
    if (state.percent === null) {
        parts.progressPct.hidden = true;
    } else {
        parts.progressPct.hidden = false;
        parts.progressPct.textContent = `${Math.max(0, Math.min(100, Math.round(state.percent)))}%`;
    }
    if (state.total > 0) {
        parts.progressBytes.hidden = false;
        parts.progressBytes.textContent = `${(state.loaded / 1024 / 1024).toFixed(1)}MB / ${(state.total / 1024 / 1024).toFixed(1)}MB`;
    } else {
        parts.progressBytes.hidden = true;
    }
}

function setImageProgress(
    visible: boolean,
    percent: number | null = null,
    loadedBytes = 0,
    totalBytes = 0
): void {
    imageProgress = visible ? { visible: true, percent, loaded: loadedBytes, total: totalBytes } : { ...HIDDEN_PROGRESS };
    renderProgress();
}

function setVideoProgress(
    visible: boolean,
    percent: number | null = null,
    loadedBytes = 0,
    totalBytes = 0
): void {
    videoProgress = visible ? { visible: true, percent, loaded: loadedBytes, total: totalBytes } : { ...HIDDEN_PROGRESS };
    renderProgress();
}

function prefersReducedMotion(): boolean {
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}

/** 打开或切到动态照片时，视频准备好后自动播放一次；reduce-motion、失败项与手动重播不触发。 */
function maybeAutoPlayVideo(photo: PhotoItem, changed: boolean): void {
    if (!changed) return;
    if (!photo.video || videoUnavailable.has(photo.id)) return;
    if (prefersReducedMotion()) return;
    void playVideo();
}

function renderFilm(): void {
    if (!parts) return;
    parts.filmTrack.replaceChildren();
    photos.forEach((photo, i) => {
        const button = el('button', 'plb-thumb');
        button.type = 'button';
        button.dataset.filmIndex = String(i);
        button.style.width = `${Math.round(64 * Math.min(Math.max(aspectOf(photo), 0.42), 2.4))}px`;
        button.setAttribute('aria-label', photo.title || `第 ${i + 1} 张`);
        if (photo.title) button.title = photo.title;
        const hash = thumbDataUrl(photo);
        if (hash) {
            const ph = el('span', 'plb-thumb-ph');
            ph.style.backgroundImage = `url("${hash}")`;
            button.append(ph);
        }
        const img = el('img');
        img.src = photo.thumbUrl || photo.originalUrl;
        img.alt = '';
        img.loading = 'lazy';
        img.draggable = false;
        button.append(img);
        button.addEventListener('click', () => {
            if (i === index) return;
            setPhoto(i, i > index ? 1 : -1, true);
        });
        parts?.filmTrack.append(button);
    });
}

function syncFilmActive(): void {
    if (!parts) return;
    parts.filmTrack.querySelectorAll<HTMLElement>('[data-film-index]').forEach((node) => {
        const active = Number(node.dataset.filmIndex) === index;
        node.classList.toggle('is-active', active);
        node.setAttribute('aria-current', active ? 'true' : 'false');
    });
}

function centerFilm(): void {
    if (!parts) return;
    const track = parts.filmTrack;
    const thumb = track.querySelector<HTMLElement>(`[data-film-index="${index}"]`);
    if (!thumb) return;
    const left = thumb.offsetLeft - (track.clientWidth - thumb.offsetWidth) / 2;
    track.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
}

function build(): Parts {
    document.querySelectorAll('.plb').forEach((node) => node.remove());
    lightboxAbort = new AbortController();
    const { signal } = lightboxAbort;

    const root = el('div', 'plb');
    root.hidden = true;
    root.tabIndex = -1;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '照片查看');

    const ambientWrap = el('div', 'plb-ambient');
    ambientWrap.setAttribute('aria-hidden', 'true');
    const ambientA = el('img', 'plb-ambient-layer');
    const ambientB = el('img', 'plb-ambient-layer');
    for (const layer of [ambientA, ambientB]) {
        layer.alt = '';
        layer.decoding = 'async';
        layer.draggable = false;
    }
    ambientWrap.append(ambientA, ambientB);

    const veil = el('div', 'plb-veil');

    const count = el('span', 'plb-counter');
    const topActions = el('div', 'plb-actions');
    const stageTop = el('div', 'plb-stage-top');

    const copyBtn = el('button', 'plb-glass');
    copyBtn.type = 'button';
    copyBtn.title = '分享';
    copyBtn.setAttribute('aria-label', '分享');
    copyBtn.append(icon('share'));

    const openLink = el('a', 'plb-glass');
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.title = '新标签打开原图';
    openLink.setAttribute('aria-label', '新标签打开原图');
    openLink.append(icon('external'));

    const closeBtn = el('button', 'plb-glass is-close');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.append(icon('close'));

    // PC 端信息栏横向折叠开关（移动端由 CSS 隐藏，继续用底部抽屉）
    const sideToggle = el('button', 'plb-glass is-side-toggle');
    sideToggle.type = 'button';
    sideToggle.setAttribute('aria-label', '收起信息栏');
    sideToggle.setAttribute('aria-expanded', 'true');
    sideToggle.append(icon('panel-right'));

    // 实况入口：放在右上角功能按钮组最左侧（PC 与移动端一致，不再固定在底部）
    const liveBadge = el('button', 'plb-live-btn');
    liveBadge.type = 'button';
    liveBadge.hidden = true;
    liveBadge.setAttribute('aria-label', '播放实况');
    liveBadge.setAttribute('aria-pressed', 'false');
    const liveIconWrap = el('span', 'plb-live-icon-wrap');
    const liveIcon = icon('live', 20);
    liveIcon.classList.add('plb-live-icon');
    liveIconWrap.append(liveIcon);
    liveBadge.append(liveIconWrap);

    stageTop.append(count, topActions);

    const body = el('div', 'plb-body');
    const stage = el('div', 'plb-stage');
    const frame = el('div', 'plb-frame');

    const makeLayer = (): Layer => {
        const layer = el('div', 'plb-slide');
        const img = el('img', 'plb-img');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        const hiImg = el('img', 'plb-img is-hi');
        hiImg.alt = '';
        hiImg.decoding = 'async';
        hiImg.draggable = false;
        hiImg.hidden = true;
        const video = el('video', 'plb-video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'none';
        video.setAttribute('muted', '');
        video.setAttribute('playsinline', '');
        video.setAttribute('aria-hidden', 'true');
        video.hidden = true;
        video.addEventListener('ended', () => {
            if (video !== parts?.layers?.[layerIndex]?.video) return;
            video.classList.remove('is-playing');
            videoPlaying = false;
            parts?.liveBadge?.classList.remove('is-playing');
            parts?.root.classList.remove('is-live-playing');
            parts?.liveBadge?.setAttribute('aria-pressed', 'false');
            try {
                video.currentTime = 0;
            } catch {
                // ignore
            }
        });
        video.addEventListener('error', () => {
            const current = photos[index];
            if (!current || video.dataset.photoId !== current.id) return;
            videoUnavailable.add(current.id);
            stopVideo();
            if (parts) parts.liveBadge.hidden = true;
            video.hidden = true;
        });
        layer.append(img, hiImg, video);
        const created: Layer = { el: layer, img, hiImg, video };
        // 成图到位即撤掉 ThumbHash 占位，避免占位图一直盖在背景上形成硬边
        bindSlidePlaceholder(created);
        return created;
    };
    const layerA = makeLayer();
    const layerB = makeLayer();
    frame.append(layerA.el, layerB.el);

    const prev = el('button', 'plb-nav is-prev');
    prev.type = 'button';
    prev.setAttribute('aria-label', '上一张');
    prev.append(icon('left', 22));
    const next = el('button', 'plb-nav is-next');
    next.type = 'button';
    next.setAttribute('aria-label', '下一张');
    next.append(icon('right', 22));

    const zoomDial = el('div', 'plb-zoom-dial');
    const zoomOut = el('button', 'plb-zoom-step');
    zoomOut.type = 'button';
    zoomOut.setAttribute('aria-label', '缩小');
    zoomOut.append(icon('minus', 12));
    const zoomTrack = el('div', 'plb-zoom-track');
    zoomTrack.setAttribute('role', 'slider');
    zoomTrack.tabIndex = 0;
    zoomTrack.setAttribute('aria-label', '照片缩放比例');
    zoomTrack.setAttribute('aria-orientation', 'horizontal');
    zoomTrack.setAttribute('aria-valuemin', '100');
    zoomTrack.setAttribute('aria-valuemax', '500');
    zoomTrack.setAttribute('aria-valuenow', '100');
    zoomTrack.setAttribute('aria-valuetext', '100%');
    const zoomTicks = el('span', 'plb-zoom-ticks');
    zoomTicks.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 7; i += 1) {
        const tick = document.createElement('i');
        if (i === 0 || i === 3 || i === 6) tick.className = 'is-major';
        zoomTicks.append(tick);
    }
    const zoomRail = el('span', 'plb-zoom-rail');
    zoomRail.setAttribute('aria-hidden', 'true');
    const zoomFill = el('span', 'plb-zoom-fill');
    zoomFill.setAttribute('aria-hidden', 'true');
    const zoomThumb = el('span', 'plb-zoom-thumb');
    zoomThumb.setAttribute('aria-hidden', 'true');
    const zoomReadout = el('span', 'plb-zoom-readout');
    zoomReadout.setAttribute('data-zoom-readout', '');
    zoomReadout.setAttribute('aria-hidden', 'true');
    zoomReadout.textContent = '100%';
    zoomTrack.append(zoomTicks, zoomRail, zoomFill, zoomThumb, zoomReadout);
    const zoomIn = el('button', 'plb-zoom-step');
    zoomIn.type = 'button';
    zoomIn.setAttribute('aria-label', '放大');
    zoomIn.append(icon('plus', 12));
    zoomDial.append(zoomOut, zoomTrack, zoomIn);

    const progress = el('div', 'plb-progress');
    progress.hidden = true;
    progress.setAttribute('role', 'status');
    progress.setAttribute('aria-live', 'polite');
    const spinner = document.createElementNS(SVG_NS, 'svg');
    spinner.setAttribute('viewBox', '0 0 24 24');
    spinner.setAttribute('width', '18');
    spinner.setAttribute('height', '18');
    spinner.setAttribute('fill', 'none');
    spinner.setAttribute('stroke', 'currentColor');
    spinner.setAttribute('stroke-width', '2');
    spinner.setAttribute('stroke-linecap', 'round');
    spinner.setAttribute('aria-hidden', 'true');
    spinner.classList.add('plb-progress-spin');
    const arc = document.createElementNS(SVG_NS, 'path');
    arc.setAttribute('d', 'M12 3a9 9 0 1 0 9 9');
    spinner.append(arc);
    const progressBody = el('div', 'plb-progress-body');
    const progressRow = el('div', 'plb-progress-row');
    const progressTitle = el('span', 'plb-progress-title');
    progressTitle.textContent = '加载中';
    const progressPct = el('span', 'plb-progress-pct');
    progressPct.hidden = true;
    progressRow.append(progressTitle, progressPct);
    const progressBytes = el('span', 'plb-progress-bytes');
    progressBytes.hidden = true;
    progressBody.append(progressRow, progressBytes);
    progress.append(spinner, progressBody);

    const lightboxTips: Array<ReturnType<typeof createTippy>[number]> = [];
    const addLightboxTip = (target: Element, content: string, placement: 'top' | 'bottom' = 'bottom') => {
        target.removeAttribute('title');
        const created = createTippy(target, { content, placement, touch: false, zIndex: 100002, appendTo: () => document.body });
        lightboxTips.push(...created);
        return created[0] ?? null;
    };
    addLightboxTip(liveBadge, '播放实况');
    addLightboxTip(copyBtn, '分享');
    addLightboxTip(openLink, '查看原图');
    addLightboxTip(closeBtn, '关闭 (Esc)');
    const sideTip = addLightboxTip(sideToggle, '收起信息栏');
    addLightboxTip(prev, '上一张 (←)', 'top');
    addLightboxTip(next, '下一张 (→)', 'top');
    addLightboxTip(zoomOut, '缩小', 'top');
    addLightboxTip(zoomIn, '放大', 'top');

    stage.append(stageTop, frame, prev, next, zoomDial, progress);

    const side = el('aside', 'plb-side');
    const sheetGrabber = el('button', 'plb-sheet-grabber');
    sheetGrabber.type = 'button';
    sheetGrabber.setAttribute('aria-label', '展开照片信息');
    sheetGrabber.title = '展开照片信息';
    const sideHead = el('div', 'plb-side-head');
    const tabs = el('div', 'plb-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '照片详情');
    const infoTab = el('button', 'plb-tab is-active');
    infoTab.type = 'button';
    infoTab.setAttribute('role', 'tab');
    infoTab.setAttribute('aria-selected', 'true');
    infoTab.append(document.createTextNode('照片信息'));
    const commentTab = el('button', 'plb-tab');
    commentTab.type = 'button';
    commentTab.setAttribute('role', 'tab');
    commentTab.setAttribute('aria-selected', 'false');
    commentTab.append(document.createTextNode('评论'));
    // 全端统一：底栏只留「照片信息 / 评论」，分享 / 原图 / 关闭固定在照片区右上角
    tabs.append(infoTab, commentTab);
    topActions.append(liveBadge, copyBtn, openLink, closeBtn, sideToggle);
    sideHead.append(tabs);

    const paneInfo = el('div', 'plb-pane plb-pane-info');
    paneInfo.setAttribute('role', 'tabpanel');
    const infoBody = el('div', 'plb-scroll');
    paneInfo.append(infoBody);
    const paneComments = el('div', 'plb-pane plb-pane-comments');
    paneComments.setAttribute('role', 'tabpanel');
    paneComments.hidden = true;
    const commentsEl = el('div', 'plb-comments');
    const commentsHint = el('p', 'plb-comments-hint');
    commentsHint.textContent = '评论由 Artalk 提供，切到本页时按需加载。';
    paneComments.append(commentsEl, commentsHint);
    side.append(sheetGrabber, sideHead, paneInfo, paneComments);

    body.append(stage);

    const film = el('footer', 'plb-film');
    const filmTrack = el('div', 'plb-film-track');
    film.append(filmTrack);

    // 底部胶片条：支持鼠标滚轮横向滚动 + 鼠标左键按住拖拽滚动（不误触发点击切图）
    filmTrack.addEventListener(
        'wheel',
        (event) => {
            const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
            if (!delta) return;
            event.preventDefault();
            event.stopPropagation();
            filmTrack.scrollLeft += delta;
        },
        { passive: false }
    );

    let filmDragging = false;
    let filmDragged = false;
    let filmDragStartX = 0;
    let filmDragStartScroll = 0;

    filmTrack.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || event.pointerType !== 'mouse') return;
        filmDragging = true;
        filmDragged = false;
        filmDragStartX = event.clientX;
        filmDragStartScroll = filmTrack.scrollLeft;
    });

    filmTrack.addEventListener('pointermove', (event) => {
        if (!filmDragging) return;
        const dx = event.clientX - filmDragStartX;
        if (!filmDragged && Math.abs(dx) > 4) {
            filmDragged = true;
            filmTrack.classList.add('is-dragging');
            filmTrack.setPointerCapture?.(event.pointerId);
        }
        if (filmDragged) {
            filmTrack.scrollLeft = filmDragStartScroll - dx;
        }
    });

    const endFilmDrag = (event: PointerEvent) => {
        if (!filmDragging) return;
        filmDragging = false;
        filmTrack.classList.remove('is-dragging');
        if (filmTrack.hasPointerCapture?.(event.pointerId)) {
            filmTrack.releasePointerCapture(event.pointerId);
        }
    };
    filmTrack.addEventListener('pointerup', endFilmDrag);
    filmTrack.addEventListener('pointercancel', endFilmDrag);
    filmTrack.addEventListener(
        'click',
        (event) => {
            if (!filmDragged) return;
            event.preventDefault();
            event.stopPropagation();
            filmDragged = false;
        },
        true
    );

    const toast = el('div', 'plb-toast');
    toast.hidden = true;

    // 侧栏是独立的一列：从顶栏下方一直到底边，胶片条只铺在图片列下面
    root.append(ambientWrap, veil, body, side, film, toast);
    document.body.appendChild(root);

    const applyTransform = () => {
        // 缩放交给布局尺寸（--plb-zoom 作用在图片宽高上），transform 只做平移：
        // 否则 2.5× 时浏览器会按 1× 栅格化再拉伸，清晰度只剩缩略图水平。
        frame.style.setProperty('--plb-zoom', `${(scale * 100).toFixed(2)}%`);
        frame.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`;
        zoomSlider?.sync(scale, LIGHTBOX_ZOOM_LIMITS);
        root.classList.toggle('is-scaled', Math.abs(scale - 1) > 0.01);
    };

    /** 放大态平移边界：只允许在照片自身范围内移动，缩回 100% 时自动归零 */
    const clampPan = () => {
        const slide = frame.querySelector<HTMLElement>('.plb-slide.is-current');
        const img = slide?.querySelector<HTMLImageElement>('.plb-img');
        if (!slide || !img || !img.naturalWidth || !img.naturalHeight) return;
        // 图片实际宽高会随 --plb-zoom 放大，边界要按“未缩放时的可用格”与 natural 尺寸重算。
        const cs = window.getComputedStyle(slide);
        const boxW = slide.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
        const boxH = slide.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
        if (!boxW || !boxH) return;
        const fit = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight);
        const scaledW = img.naturalWidth * fit * scale;
        const scaledH = img.naturalHeight * fit * scale;
        const stageW = stage.clientWidth;
        const stageH = stage.clientHeight;
        const limitX = Math.max(0, (scaledW - stageW) / 2);
        const limitY = Math.max(0, (scaledH - stageH) / 2);
        tx = Math.max(-limitX, Math.min(limitX, tx));
        ty = Math.max(-limitY, Math.min(limitY, ty));
    };

    const setZoom = (value: number, anchorX?: number, anchorY?: number) => {
        const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
        const rect = stage.getBoundingClientRect();
        const ax = anchorX ?? rect.left + rect.width / 2;
        const ay = anchorY ?? rect.top + rect.height / 2;
        const cx = ax - rect.left - rect.width / 2;
        const cy = ay - rect.top - rect.height / 2;
        const worldX = (cx - tx) / scale;
        const worldY = (cy - ty) / scale;
        scale = clamped;
        tx = cx - worldX * scale;
        ty = cy - worldY * scale;
        clampPan();
        applyTransform();
        if (scale > 1.05) loader?.kick();
    };

    const resetTransform = (animate = false) => {
        scale = 1;
        tx = 0;
        ty = 0;
        clampPan();
        frame.style.transition = animate
            ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), --plb-zoom 240ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'none';
        applyTransform();
        if (animate) {
            window.setTimeout(() => {
                if (parts) parts.frame.style.transition = '';
            }, 260);
        }
    };

    let toastTimer = 0;
    const showToast = (text: string) => {
        toast.textContent = text;
        toast.hidden = false;
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
            toast.hidden = true;
        }, 1600);
    };

    const close = () => {
        if (!isOpen) return;
        isOpen = false;
        shareSheet?.close();
        window.clearTimeout(swapTimer);
        swapTimer = 0;
        loader?.cancel();
        setImageProgress(false);
        stopVideo();
        comments?.destroy();
        root.classList.remove('is-open');
        document.documentElement.classList.remove('plb-open');
        window.setTimeout(() => {
            if (!parts || isOpen) return;
            parts.root.hidden = true;
            for (const layer of parts.layers) {
                layer.el.hidden = true;
                layer.el.classList.remove('is-current', 'is-leaving');
                layer.el.style.removeProperty('--out-x');
                layer.el.style.removeProperty('--in-x');
                layer.el.style.backgroundImage = '';
                clearLayerImg(layer);
            }
            resetTransform(false);
        }, 200);
        lastFocus?.focus?.({ preventScroll: true });
        lastFocus = null;
        document.dispatchEvent(new CustomEvent('photo-lightbox:close'));
    };

    copyBtn.addEventListener('click', () => {
        const photo = photos[index];
        if (!photo) return;
        if (!shareSheet) {
            shareSheet = createShareSheet({
                mount: root,
                getAlbumTitle: (target) => albumTitles[albumSlugOf(target)] || '1900.live',
                getLink: (target) => {
                    const url = new URL(`${window.location.origin}/photos/`);
                    const slug = albumSlugOf(target);
                    if (slug) url.searchParams.set('album', slug);
                    url.searchParams.set('p', target.id);
                    return url.toString();
                },
                notify: showToast,
                signal
            });
        }
        shareSheet.open(photo);
    });
    closeBtn.addEventListener('click', close);

    // 实况入口：点击切换播放；长按（按住播、松手停）
    let liveHoldTimer = 0;
    let liveLongHold = false;
    let suppressLiveClick = false;
    const endLiveHold = () => {
        window.clearTimeout(liveHoldTimer);
        liveHoldTimer = 0;
        if (liveLongHold) {
            liveLongHold = false;
            stopVideo();
        }
    };
    liveBadge.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        suppressLiveClick = false;
        liveLongHold = false;
        // 捕获指针：手指按在按钮边缘轻微滑动越界时也不会触发 pointerleave 提前停播
        try {
            liveBadge.setPointerCapture(event.pointerId);
        } catch {
            // 合成事件或不支持指针捕获的环境忽略
        }
        liveHoldTimer = window.setTimeout(() => {
            liveHoldTimer = 0;
            liveLongHold = true;
            suppressLiveClick = true;
            void playVideo();
        }, 260);
    });
    liveBadge.addEventListener('pointerup', endLiveHold);
    liveBadge.addEventListener('pointercancel', endLiveHold);
    liveBadge.addEventListener('pointerleave', endLiveHold);
    liveBadge.addEventListener('contextmenu', (event) => event.preventDefault());
    liveBadge.addEventListener('click', (event) => {
        event.stopPropagation();
        if (suppressLiveClick) {
            suppressLiveClick = false;
            return;
        }
        if (videoPlaying && activeVideoId === photos[index]?.id) {
            stopVideo();
            syncLiveBadge();
        } else {
            void playVideo();
        }
    });
    veil.addEventListener('click', close);
    prev.addEventListener('click', () => setPhoto(index - 1, -1, true));
    next.addEventListener('click', () => setPhoto(index + 1, 1, true));
    zoomOut.addEventListener('click', () => setZoom(steppedScale(scale, -1, LIGHTBOX_ZOOM_LIMITS)));
    zoomIn.addEventListener('click', () => setZoom(steppedScale(scale, 1, LIGHTBOX_ZOOM_LIMITS)));

    zoomSlider = createZoomSlider({
        root: zoomDial,
        track: zoomTrack,
        orientation: 'horizontal',
        zoomable: () => isOpen,
        getLimits: () => LIGHTBOX_ZOOM_LIMITS,
        getScale: () => scale,
        zoomBy: (factor) => setZoom(scale * factor)
    });
    zoomSlider.attach(signal);

    // 舞台手势：拖动 / 滑动切图 / 双指缩放 / 滚轮 / 双击，状态机在 stage-gestures.ts
    const transform = {
        get scale() {
            return scale;
        },
        set scale(value: number) {
            scale = value;
        },
        get tx() {
            return tx;
        },
        set tx(value: number) {
            tx = value;
        },
        get ty() {
            return ty;
        },
        set ty(value: number) {
            ty = value;
        }
    };
    attachStageGestures({
        stage,
        frame,
        transform,
        setZoom,
        resetTransform,
        clampPan,
        applyTransform,
        onSwipe: (dir) => setPhoto(index + dir, dir, true),
        signal
    });

    // 左右切图按钮：闲置约 1.9s 自动淡出，指针移动/触控/键盘/悬停都会唤醒
    let navIdleTimer = 0;
    const stopNav = () => {
        window.clearTimeout(navIdleTimer);
        navIdleTimer = 0;
    };
    const wakeNav = () => {
        if (!isOpen) return;
        root.classList.add('is-nav-active');
        stopNav();
        navIdleTimer = window.setTimeout(() => {
            navIdleTimer = 0;
            if (!isOpen) return;
            if (prev.matches(':hover') || next.matches(':hover')) return;
            if (document.activeElement === prev || document.activeElement === next) return;
            root.classList.remove('is-nav-active');
        }, 1900);
    };
    root.addEventListener('pointermove', wakeNav, { passive: true });
    root.addEventListener('pointerdown', wakeNav, { passive: true });
    for (const nav of [prev, next]) {
        nav.addEventListener('mouseenter', () => {
            stopNav();
            root.classList.add('is-nav-active');
        });
        nav.addEventListener('mouseleave', wakeNav);
        nav.addEventListener('focus', wakeNav);
        nav.addEventListener('click', wakeNav);
    }

    const onKeydown = (event: KeyboardEvent) => {
        if (!isOpen) return;
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
        if (shareSheet?.isOpen()) {
            if (event.key === 'Escape') {
                event.preventDefault();
                shareSheet.close();
            }
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            wakeNav();
            setPhoto(index - 1, -1, true);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            wakeNav();
            setPhoto(index + 1, 1, true);
        } else if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            setZoom(scale + 0.5);
        } else if (event.key === '-') {
            event.preventDefault();
            setZoom(scale - 0.5);
        } else if (event.key === '0') {
            event.preventDefault();
            resetTransform(true);
        }
    };
    window.addEventListener('keydown', onKeydown);
    activeKeydown = onKeydown;

    const syncTabs = () => {
        const open = root.classList.contains('is-card-open');
        const sideLabel = open ? '收起信息栏' : '展开信息栏';
        sideToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        sideToggle.setAttribute('aria-label', sideLabel);
        sideTip?.setContent(sideLabel);
        const grabberLabel = open ? '收起照片信息' : '展开照片信息';
        sheetGrabber.setAttribute('aria-label', grabberLabel);
        sheetGrabber.title = grabberLabel;
        for (const [button, name] of [
            [infoTab, 'info'],
            [commentTab, 'comments']
        ] as const) {
            const isActive = open && name === activeTab;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
        }
    };

    const setTab = (tab: 'info' | 'comments') => {
        activeTab = tab;
        paneInfo.hidden = tab !== 'info';
        paneComments.hidden = tab !== 'comments';
        syncTabs();
        if (tab === 'comments') comments?.ensure(photos[index] ? commentKey(photos[index]) : '');
    };

    // PC 常驻展开：窗口从窄屏变宽时补上展开态，变窄时回到移动端默认收起。
    const desktopQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
    desktopQuery.addEventListener(
        'change',
        (event) => {
            root.classList.toggle('is-card-open', event.matches);
            syncTabs();
        },
        { signal }
    );

    // 点 tab 切换内容：移动端再点同一个 tab 收起；PC 常驻展开，只切 Tab
    const toggleTab = (tab: 'info' | 'comments') => {
        const intent = resolveTabClick({
            isDesktop: isDesktop(),
            isCardOpen: root.classList.contains('is-card-open'),
            activeTab,
            clickedTab: tab
        });
        if (intent === 'collapse-card') {
            root.classList.remove('is-card-open');
            syncTabs();
            return;
        }
        root.classList.add('is-card-open');
        setTab(tab);
    };
    const collapseSheet = () => {
        // PC 信息栏不提供收起：不允许 Tab 点击或顶部下拉把内容区收空
        if (!canCollapseSheet({ isDesktop: isDesktop(), isCardOpen: root.classList.contains('is-card-open') })) return;
        root.classList.remove('is-card-open');
        syncTabs();
    };
    const expandSheet = () => {
        if (root.classList.contains('is-card-open')) return;
        root.classList.add('is-card-open');
        setTab(activeTab);
    };
    const toggleSheet = () => {
        if (root.classList.contains('is-card-open')) collapseSheet();
        else expandSheet();
    };

    // 移动端抽屉抓取条：单击切换展开/收起；拖拽超过阈值同样可收可放，拖拽后的 click 不再重复切换。
    let grabberDragStartY = 0;
    let grabberTracking = false;
    let grabberDragged = false;
    sheetGrabber.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        grabberTracking = true;
        grabberDragged = false;
        grabberDragStartY = event.clientY;
    });
    window.addEventListener(
        'pointermove',
        (event) => {
            if (!grabberTracking) return;
            const dy = event.clientY - grabberDragStartY;
            if (Math.abs(dy) > 8) grabberDragged = true;
            if (dy > 48) {
                grabberTracking = false;
                collapseSheet();
            } else if (dy < -48) {
                grabberTracking = false;
                expandSheet();
            }
        },
        { passive: true, signal }
    );
    const endGrabberDrag = () => {
        grabberTracking = false;
    };
    window.addEventListener('pointerup', endGrabberDrag, { passive: true, signal });
    window.addEventListener('pointercancel', endGrabberDrag, { passive: true, signal });
    sheetGrabber.addEventListener('click', (event) => {
        event.stopPropagation();
        if (grabberDragged) {
            grabberDragged = false;
            return;
        }
        toggleSheet();
    });

    // 顶部区域下拉 > 48px 直接收起卡片（点按 Tab 仍按点击处理）
    attachSheetDrag(
        sideHead,
        () => root.classList.contains('is-card-open'),
        collapseSheet,
        signal
    );

    infoTab.addEventListener('click', () => toggleTab('info'));
    commentTab.addEventListener('click', () => toggleTab('comments'));
    sideToggle.addEventListener('click', () => {
        if (root.classList.contains('is-card-open')) {
            root.classList.remove('is-card-open');
            syncTabs();
            return;
        }
        root.classList.add('is-card-open');
        setTab(activeTab);
    });

    ambient = createAmbient([ambientA, ambientB]);
    comments = createComments({
        getPane: () => paneComments,
        getContainer: () => commentsEl,
        isOpen: () => isOpen,
        currentKey: () => (photos[index] ? commentKey(photos[index]) : '')
    });
    loader = createImageLoader({
        isOpen: () => isOpen,
        currentImg: () => parts?.layers[layerIndex]?.hiImg ?? null,
        setProgress: setImageProgress,
        cache: cacheOriginalUrl
    });

    controls = { close, setZoom, resetTransform };

    const onRatingExternal = (event: Event) => {
        const detail = (event as CustomEvent<{ photoId?: string }>).detail;
        const current = photos[index];
        if (!isOpen || !current || detail?.photoId !== current.id) return;
        renderInfo(current, { body: infoBody, albumTitles, onAlbumSelect: albumSelectHandler, onTagSelect: tagSelectHandler });
    };
    window.addEventListener(RATING_CHANGE_EVENT, onRatingExternal, { signal });

    return {
        root,
        layers: [layerA, layerB],
        frame,
        count,
        filmTrack,
        infoBody,
        openLink,
        prevNav: prev,
        nextNav: next,
        progress,
        progressPct,
        progressBytes,
        progressTitle,
        liveBadge,
        wakeNav,
        stopNav,
        syncTabs,
        setTab,
        destroyTips: () => {
            lightboxTips.forEach((tip) => tip.destroy());
            lightboxTips.length = 0;
        }
    };
}

// ---------------- 相邻照片预取 ----------------

const prefetched = new Map<string, HTMLImageElement>();

function prefetchNeighbors(): void {
    // 只预取相邻照片的缩略图：翻页先有图，又不平白吃掉原图流量
    for (const offset of [1, -1]) {
        const neighbor = photos[index + offset];
        if (!neighbor || prefetched.has(neighbor.id)) continue;
        const url = neighbor.thumbUrl || neighbor.originalUrl;
        if (!url) continue;
        const img = new Image();
        img.decoding = 'async';
        img.loading = 'lazy';
        img.src = url;
        void img.decode?.().catch(() => {});
        prefetched.set(neighbor.id, img);
        if (prefetched.size > 12) {
            const oldest = prefetched.keys().next().value;
            if (oldest) prefetched.delete(oldest);
        }
    }
}

// ---------------- 切图 ----------------

function setPhoto(nextIndex: number, direction: number, animate = true): void {
    if (!parts || photos.length === 0) return;
    const clamped = Math.max(0, Math.min(photos.length - 1, nextIndex));
    const changed = clamped !== index;
    if (changed) shareSheet?.close();
    index = clamped;
    const photo = photos[index];
    clearVideoLayers();
    setImageProgress(false);

    const cachedOriginal = originalBlobCache.get(photo.id) || '';
    const initialSrc = cachedOriginal || photo.thumbUrl || photo.originalUrl;

    const currentLayer = parts.layers[layerIndex];
    const otherLayer = parts.layers[layerIndex === 0 ? 1 : 0];
    const isThumbPreview = Boolean(photo.originalUrl && !cachedOriginal && photo.originalUrl !== photo.thumbUrl);
    const plan = planSlideSwap({ changed, animate, direction, placeholder: thumbDataUrl(photo) });
    window.clearTimeout(swapTimer);
    swapTimer = 0;
    if (!changed) {
        currentLayer.el.hidden = false;
        currentLayer.el.classList.remove('is-leaving');
        currentLayer.el.style.removeProperty('--out-x');
        currentLayer.el.style.setProperty('--in-x', '0px');
        currentLayer.el.style.backgroundImage = '';
        currentLayer.hiImg.hidden = true;
        currentLayer.hiImg.classList.remove('is-ready');
        currentLayer.hiImg.removeAttribute('src');
        currentLayer.img.classList.toggle('is-thumb', isThumbPreview);
        currentLayer.img.src = initialSrc;
        // 命中缓存时不会再派发 load，这里补一次就绪检查
        syncSlidePlaceholder(currentLayer);
        currentLayer.el.classList.add('is-current');
        otherLayer.el.hidden = true;
        otherLayer.el.classList.remove('is-current', 'is-leaving');
        otherLayer.el.style.removeProperty('--out-x');
        otherLayer.el.style.removeProperty('--in-x');
        otherLayer.el.style.backgroundImage = '';
        clearLayerImg(otherLayer);
    } else {
        const nextLayer = otherLayer;
        controls?.resetTransform(false);
        nextLayer.el.classList.remove('is-current', 'is-leaving');
        nextLayer.el.style.removeProperty('--out-x');
        nextLayer.el.hidden = false;
        nextLayer.hiImg.hidden = true;
        nextLayer.hiImg.classList.remove('is-ready');
        nextLayer.hiImg.removeAttribute('src');
        // 目标图 ThumbHash 铺底：仅在目标图未解码时垫底，成图就绪后立即清除
        nextLayer.el.style.backgroundImage = plan.placeholder ? `url("${plan.placeholder}")` : '';
        nextLayer.img.classList.toggle('is-thumb', isThumbPreview);
        nextLayer.img.src = initialSrc;
        syncSlidePlaceholder(nextLayer);

        if (plan.animateSwap) {
            currentLayer.el.classList.remove('is-current');
            currentLayer.el.style.setProperty('--out-x', plan.outgoingX);
            currentLayer.el.classList.add('is-leaving');

            nextLayer.el.style.setProperty('--in-x', plan.incomingX);
            void nextLayer.el.offsetWidth;
            nextLayer.el.classList.add('is-current');

            swapTimer = window.setTimeout(() => {
                swapTimer = 0;
                currentLayer.el.hidden = true;
                currentLayer.el.classList.remove('is-leaving');
                currentLayer.el.style.removeProperty('--out-x');
                currentLayer.el.style.backgroundImage = '';
                clearLayerImg(currentLayer);
            }, SWAP_CLEANUP_MS);
        } else {
            currentLayer.el.hidden = true;
            currentLayer.el.classList.remove('is-current', 'is-leaving');
            currentLayer.el.style.removeProperty('--out-x');
            currentLayer.el.style.backgroundImage = '';
            clearLayerImg(currentLayer);

            nextLayer.el.style.setProperty('--in-x', '0px');
            nextLayer.el.classList.add('is-current');
        }
        layerIndex = layerIndex === 0 ? 1 : 0;
    }

    const activeLayer = parts.layers[layerIndex];
    parts.count.textContent = `${index + 1} / ${photos.length}`;
    parts.prevNav.hidden = index <= 0;
    parts.nextNav.hidden = index >= photos.length - 1;
    parts.openLink.href = photo.originalUrl;
    activeLayer.img.alt = photo.title || '相册照片';
    activeLayer.hiImg.alt = photo.title || '相册照片';
    ambient?.show(photo, !animate);
    renderInfo(photo, { body: parts.infoBody, albumTitles, onAlbumSelect: albumSelectHandler, onTagSelect: tagSelectHandler });
    void loadAllRatings().then(() => {
        if (!isOpen || !parts || photos[index]?.id !== photo.id) return;
        renderInfo(photo, { body: parts.infoBody, albumTitles, onAlbumSelect: albumSelectHandler, onTagSelect: tagSelectHandler });
    });
    syncLiveBadge();
    syncFilmActive();
    centerFilm();
    if (activeTab === 'comments') comments?.ensure(commentKey(photo));

    if (cachedOriginal) {
        // 已缓存原图时不会发起新的加载：先取消旧请求，避免迟到的回调盖到本层。
        loader?.cancel();
        setImageProgress(false);
    } else if (photo.originalUrl && photo.originalUrl !== photo.thumbUrl) {
        // 灯箱先显示缩略图，原图由 image-loader 流式加载并按字节显示进度
        loader?.load(photo);
    } else {
        loader?.cancel();
        setImageProgress(false);
    }
    prefetchNeighbors();
    maybeAutoPlayVideo(photo, changed);
}

// ---------------- 对外接口 ----------------

export function openPhotoLightbox(
    list: PhotoItem[],
    startIndex = 0,
    titles: Record<string, string> = {},
    options: { onAlbumSelect?: (slug: string) => void; onTagSelect?: (tag: string) => void } = {}
): void {
    if (parts && !parts.root.isConnected) resetPhotoLightbox();
    if (list.length === 0) return;
    photos = list;
    albumTitles = titles;
    albumSelectHandler = options.onAlbumSelect ?? null;
    tagSelectHandler = options.onTagSelect ?? null;
    if (!parts) parts = build();
    ambient?.reset();
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    isOpen = true;
    index = -1;
    layerIndex = 0;
    parts.root.hidden = false;
    parts.root.classList.add('is-open');
    parts.root.classList.toggle('is-card-open', isDesktop());
    parts.wakeNav();
    parts.syncTabs();
    document.documentElement.classList.add('plb-open');
    controls?.resetTransform(false);
    renderFilm();
    setPhoto(Math.max(0, Math.min(list.length - 1, startIndex)), 1, false);
    parts.setTab('info');
    parts.root.focus({ preventScroll: true });
    document.addEventListener('astro:before-swap', resetPhotoLightbox, { once: true });
}

export function closePhotoLightbox(): void {
    controls?.close();
}

export function resetPhotoLightbox(): void {
    window.clearTimeout(swapTimer);
    swapTimer = 0;
    shareSheet?.destroy();
    shareSheet = null;
    zoomSlider?.destroy();
    zoomSlider = null;
    parts?.destroyTips();
    parts?.stopNav();
    loader?.cancel();
    loader = null;
    clearVideoLayers();
    clearVideoCache();
    comments?.destroy();
    comments = null;
    ambient = null;
    isOpen = false;
    lightboxAbort.abort();
    for (const url of originalBlobCache.values()) URL.revokeObjectURL(url);
    originalBlobCache.clear();
    if (activeKeydown) {
        window.removeEventListener('keydown', activeKeydown);
        activeKeydown = null;
    }
    photos = [];
    albumSelectHandler = null;
    tagSelectHandler = null;
    index = -1;
    layerIndex = 0;
    imageProgress = { ...HIDDEN_PROGRESS };
    videoProgress = { ...HIDDEN_PROGRESS };
    scale = 1;
    tx = 0;
    ty = 0;
    activeTab = 'info';
    document.documentElement.classList.remove('plb-open');
    document.querySelectorAll('.plb').forEach((node) => node.remove());
    parts = null;
    controls = null;
    lastFocus = null;
}
