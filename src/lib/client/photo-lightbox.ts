/**
 * 沉浸照片灯箱（Afilmory 布局与交互，自研 DOM/CSS）——装配与切图协调层。
 *
 * 分层职责：
 * - stage-dom.ts：静态 DOM 骨架与图层清理；ambient / info-panel / image-loader / video-source：既有能力模块；
 * - live-state.ts + live-player.ts：显式 Live Photo/视频状态机（idle/loading/playing/paused/ended/error）与长按交互；
 * - progress-card.ts：视频与原图双层进度合成；filmstrip.ts：底部胶片条；stage-transform.ts：缩放/平移；
 * - slide-swapper.ts：双缓冲切图层交换；panel-sheet.ts：信息栏 Tab 与移动端抽屉；
 * - keyboard.ts：键盘判定、Tab 焦点锁与箭头闲置淡出；original-cache.ts：原图 Blob LRU 缓存与缩略图预取。
 *
 * 清理：resetPhotoLightbox() 由 astro:before-swap 与 photos-explorer 调用；销毁全部计时器、
 * AbortController 监听、视频/原图 Blob 缓存、tippy 与评论实例，并移除根节点锁滚动标记。
 */
import type { PhotoItem } from '../photos/types';
import { createTippy } from './tippy';
import { createAmbient, type AmbientController } from './lightbox/ambient';
import { albumSlugOf, commentKey } from './lightbox/dom';
import { createImageLoader, type ImageLoaderController } from './lightbox/image-loader';
import { createComments, renderInfo, type CommentsController } from './lightbox/info-panel';
import { attachStageGestures } from './lightbox/stage-gestures';
import { clearVideoCache } from './lightbox/video-source';
import { createShareSheet, type ShareSheetController } from './lightbox/share-sheet';
import { createZoomSlider, steppedScale, type ZoomSliderController } from './photo-canvas/zoom-slider';
import { loadAllRatings, RATING_CHANGE_EVENT } from './photo-ratings';
import { clearStageLayer, createStageDom, type StageLayer } from './lightbox/stage-dom';
import { createLivePlayer, type LivePlayerController } from './lightbox/live-player';
import { createProgressCard, type ProgressCardController } from './lightbox/progress-card';
import { attachFilmTrackGestures, centerFilmThumb, renderFilmTrack, syncFilmActive } from './lightbox/filmstrip';
import { createStageTransform, LIGHTBOX_ZOOM_LIMITS, type StageTransformController } from './lightbox/stage-transform';
import { applySlideLayersSwap } from './lightbox/slide-swapper';
import { createPanelSheet, type PanelSheetController } from './lightbox/panel-sheet';
import { attachNavIdleBehavior, cycleFocusInside, resolveLightboxKeyAction } from './lightbox/keyboard';
import { cacheOriginalUrl, clearOriginalCache, getCachedOriginal, prefetchThumbNeighbors } from './lightbox/original-cache';

type Parts = {
    root: HTMLDivElement;
    layers: [StageLayer, StageLayer];
    frame: HTMLDivElement;
    count: HTMLElement;
    filmTrack: HTMLElement;
    infoBody: HTMLElement;
    prevNav: HTMLButtonElement;
    nextNav: HTMLButtonElement;
};

let parts: Parts | null = null;
let ambient: AmbientController | null = null;
let comments: CommentsController | null = null;
let loader: ImageLoaderController | null = null;
let zoomSlider: ZoomSliderController | null = null;
let livePlayer: LivePlayerController | null = null;
let progressCard: ProgressCardController | null = null;
let stageTransform: StageTransformController | null = null;
let panelSheet: PanelSheetController | null = null;
let shareSheet: ShareSheetController | null = null;
let navIdle: { wake: () => void; stop: () => void } | null = null;
let lightboxTips: Array<{ destroy: () => void }> = [];
let lightboxAbort = new AbortController();

let swapTimer = 0;
let closeTimer = 0;
let toastTimer = 0;
let isOpen = false;
let photos: PhotoItem[] = [];
let index = -1;
let layerIndex = 0;
let lastFocus: HTMLElement | null = null;
let albumTitles: Record<string, string> = {};
let albumSelectHandler: ((slug: string) => void) | null = null;
let tagSelectHandler: ((tag: string) => void) | null = null;

/** PC（信息栏常驻展开）与移动端（底部抽屉）的唯一断点，与 CSS 58.0625rem 对齐。 */
const DESKTOP_MEDIA_QUERY = '(min-width: 58.0625rem)';
const isDesktop = () => window.matchMedia(DESKTOP_MEDIA_QUERY).matches;

function isReducedMotion(): boolean {
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}

function showToast(text: string) {
    const toast = parts?.root.querySelector<HTMLElement>('.plb-toast');
    if (!toast) return;
    toast.textContent = text;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
        toast.hidden = true;
        toastTimer = 0;
    }, 1600);
}

function close(): void {
    if (!isOpen || !parts) return;
    isOpen = false;
    shareSheet?.close();
    window.clearTimeout(swapTimer);
    window.clearTimeout(closeTimer);
    swapTimer = 0;
    loader?.cancel();
    progressCard?.setImageProgress(false);
    livePlayer?.stop();
    comments?.destroy();
    parts.root.classList.remove('is-open');
    document.documentElement.classList.remove('plb-open');
    closeTimer = window.setTimeout(() => {
        closeTimer = 0;
        if (!parts || isOpen) return;
        parts.root.hidden = true;
        for (const layer of parts.layers) {
            layer.el.hidden = true;
            layer.el.classList.remove('is-current', 'is-leaving');
            layer.el.style.removeProperty('--out-x');
            layer.el.style.removeProperty('--in-x');
            layer.el.style.backgroundImage = '';
            clearStageLayer(layer);
        }
        livePlayer?.clearLayers();
        stageTransform?.resetTransform(false);
    }, 200);
    lastFocus?.focus?.({ preventScroll: true });
    lastFocus = null;
    document.dispatchEvent(new CustomEvent('photo-lightbox:close'));
}

function build(): Parts {
    lightboxAbort = new AbortController();
    const { signal } = lightboxAbort;

    let live: LivePlayerController | null = null;
    const dom = createStageDom({
        onVideoEnded: (video) => live?.handleEnded(video),
        onVideoError: (video) => live?.handleError(video)
    });
    const progress = createProgressCard({
        progress: dom.progress,
        progressPct: dom.progressPct,
        progressBytes: dom.progressBytes,
        progressTitle: dom.progressTitle
    });
    live = createLivePlayer({
        getVideos: () => dom.layers.map((layer) => layer.video),
        getCurrentVideo: () => dom.layers[layerIndex]?.video ?? null,
        getPhoto: () => photos[index],
        getBadge: () => dom.liveBadge,
        getRoot: () => dom.root,
        setVideoProgress: progress.setVideoProgress,
        isReducedMotion,
        signal
    });
    progressCard = progress;
    livePlayer = live;

    lightboxTips = [];
    const addLightboxTip = (target: Element, content: string, placement: 'top' | 'bottom' = 'bottom') => {
        target.removeAttribute('title');
        const created = createTippy(target, { content, placement, touch: false, zIndex: 100002, appendTo: () => document.body });
        lightboxTips.push(...created);
        return created[0] ?? null;
    };
    addLightboxTip(dom.liveBadge, '播放实况');
    addLightboxTip(dom.copyBtn, '分享');
    addLightboxTip(dom.closeBtn, '关闭 (Esc)');
    const sideTip = addLightboxTip(dom.sideToggle, '收起信息栏');
    addLightboxTip(dom.prevNav, '上一张 (←)', 'top');
    addLightboxTip(dom.nextNav, '下一张 (→)', 'top');
    addLightboxTip(dom.zoomOut, '缩小', 'top');
    addLightboxTip(dom.zoomIn, '放大', 'top');

    const createdParts: Parts = {
        root: dom.root,
        layers: dom.layers,
        frame: dom.frame,
        count: dom.count,
        filmTrack: dom.filmTrack,
        infoBody: dom.infoBody,
        prevNav: dom.prevNav,
        nextNav: dom.nextNav
    };
    parts = createdParts;

    stageTransform = createStageTransform({
        root: dom.root,
        frame: dom.frame,
        stage: dom.stage,
        getZoomSlider: () => zoomSlider,
        kickLoader: () => {
            if (typeof loader?.kick === 'function') loader.kick();
        }
    });

    comments = createComments({
        getPane: () => dom.paneComments,
        getContainer: () => dom.commentsEl,
        isOpen: () => isOpen,
        currentKey: () => (photos[index] ? commentKey(photos[index]) : '')
    });
    loader = createImageLoader({
        isOpen: () => isOpen,
        currentImg: () => parts?.layers[layerIndex]?.hiImg ?? null,
        setProgress: progress.setImageProgress,
        cache: cacheOriginalUrl
    });

    panelSheet = createPanelSheet({
        root: dom.root,
        sideToggle: dom.sideToggle,
        sheetGrabber: dom.sheetGrabber,
        sideHead: dom.sideHead,
        infoTab: dom.infoTab,
        commentTab: dom.commentTab,
        paneInfo: dom.paneInfo,
        paneComments: dom.paneComments,
        sideLabelEl: sideTip,
        isDesktop,
        signal,
        getPhotoKey: () => (photos[index] ? commentKey(photos[index]) : ''),
        ensureComments: (key) => comments?.ensure(key)
    });

    navIdle = attachNavIdleBehavior({ root: dom.root, prev: dom.prevNav, next: dom.nextNav, isOpen: () => isOpen });
    attachFilmTrackGestures(dom.filmTrack, signal);

    zoomSlider = createZoomSlider({
        root: dom.zoomDial,
        track: dom.zoomTrack,
        orientation: 'horizontal',
        zoomable: () => isOpen,
        getLimits: () => LIGHTBOX_ZOOM_LIMITS,
        getScale: () => stageTransform?.transform.scale ?? 1,
        zoomBy: (factor) => stageTransform?.setZoom((stageTransform?.transform.scale ?? 1) * factor)
    });
    zoomSlider.attach(signal);

    attachStageGestures({
        stage: dom.stage,
        frame: dom.frame,
        transform: {
            get scale() {
                return stageTransform?.transform.scale ?? 1;
            },
            set scale(value: number) {
                if (stageTransform) stageTransform.transform.scale = value;
            },
            get tx() {
                return stageTransform?.transform.tx ?? 0;
            },
            set tx(value: number) {
                if (stageTransform) stageTransform.transform.tx = value;
            },
            get ty() {
                return stageTransform?.transform.ty ?? 0;
            },
            set ty(value: number) {
                if (stageTransform) stageTransform.transform.ty = value;
            }
        },
        setZoom: (value, ax, ay) => stageTransform?.setZoom(value, ax, ay),
        resetTransform: (animate) => stageTransform?.resetTransform(animate),
        clampPan: () => stageTransform?.clampPan(),
        applyTransform: () => stageTransform?.applyTransform(),
        onSwipe: (dir) => setPhoto(index + dir, dir, true),
        signal
    });

    dom.copyBtn.addEventListener('click', () => {
        const photo = photos[index];
        if (!photo) return;
        if (!shareSheet) {
            shareSheet = createShareSheet({
                mount: dom.root,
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
    }, { signal });
    dom.closeBtn.addEventListener('click', close, { signal });
    dom.veil.addEventListener('click', close, { signal });
    dom.prevNav.addEventListener('click', () => setPhoto(index - 1, -1, true), { signal });
    dom.nextNav.addEventListener('click', () => setPhoto(index + 1, 1, true), { signal });
    dom.zoomOut.addEventListener('click', () => {
        if (stageTransform) stageTransform.setZoom(steppedScale(stageTransform.transform.scale, -1, LIGHTBOX_ZOOM_LIMITS));
    }, { signal });
    dom.zoomIn.addEventListener('click', () => {
        if (stageTransform) stageTransform.setZoom(steppedScale(stageTransform.transform.scale, 1, LIGHTBOX_ZOOM_LIMITS));
    }, { signal });

    window.addEventListener('keydown', (event) => {
        if (!isOpen) return;
        const target = event.target as HTMLElement | null;
        const action = resolveLightboxKeyAction(
            event.key,
            target?.tagName,
            Boolean(target?.isContentEditable),
            Boolean(shareSheet?.isOpen())
        );
        if (!action) return;
        if (action !== 'focus-cycle') event.preventDefault();
        if (action === 'close-share') shareSheet?.close();
        else if (action === 'close') close();
        else if (action === 'prev') {
            navIdle?.wake();
            setPhoto(index - 1, -1, true);
        } else if (action === 'next') {
            navIdle?.wake();
            setPhoto(index + 1, 1, true);
        } else if (action === 'zoom-in' && stageTransform) stageTransform.setZoom(stageTransform.transform.scale + 0.5);
        else if (action === 'zoom-out' && stageTransform) stageTransform.setZoom(stageTransform.transform.scale - 0.5);
        else if (action === 'zoom-reset') stageTransform?.resetTransform(true);
        else if (action === 'focus-cycle') cycleFocusInside(dom.root, event);
    }, { signal });

    ambient = createAmbient(dom.ambientLayers);

    window.addEventListener(RATING_CHANGE_EVENT, (event) => {
        const detail = (event as CustomEvent<{ photoId?: string }>).detail;
        const current = photos[index];
        if (!isOpen || !current || detail?.photoId !== current.id) return;
        renderInfo(current, { body: dom.infoBody, albumTitles, onAlbumSelect: albumSelectHandler, onTagSelect: tagSelectHandler });
    }, { signal });

    return createdParts;
}

function renderInfoNow(photo: PhotoItem): void {
    if (!parts) return;
    renderInfo(photo, { body: parts.infoBody, albumTitles, onAlbumSelect: albumSelectHandler, onTagSelect: tagSelectHandler });
}

function setPhoto(nextIndex: number, direction: number, animate = true): void {
    if (!parts || photos.length === 0) return;
    const clamped = Math.max(0, Math.min(photos.length - 1, nextIndex));
    const changed = clamped !== index;
    if (changed) shareSheet?.close();
    index = clamped;
    const photo = photos[index];
    livePlayer?.clearLayers();
    progressCard?.setImageProgress(false);

    const cachedOriginal = getCachedOriginal(photo.id);
    const initialSrc = cachedOriginal || photo.thumbUrl || photo.originalUrl;
    const isThumbPreview = Boolean(photo.originalUrl && !cachedOriginal && photo.originalUrl !== photo.thumbUrl);

    window.clearTimeout(swapTimer);
    const swapped = applySlideLayersSwap({
        layers: parts.layers,
        layerIndex,
        changed,
        animate,
        direction,
        photo,
        initialSrc,
        isThumbPreview,
        resetTransform: () => stageTransform?.resetTransform(false)
    });
    swapTimer = swapped.swapTimer;
    layerIndex = swapped.nextLayerIndex;

    const activeLayer = parts.layers[layerIndex];
    parts.count.textContent = `${index + 1} / ${photos.length}`;
    parts.prevNav.hidden = index <= 0;
    parts.nextNav.hidden = index >= photos.length - 1;
    activeLayer.img.alt = photo.title || '相册照片';
    activeLayer.hiImg.alt = photo.title || '相册照片';
    ambient?.show(photo, !animate);
    renderInfoNow(photo);
    void loadAllRatings().then(() => {
        if (!isOpen || !parts || photos[index]?.id !== photo.id) return;
        renderInfoNow(photo);
    });
    livePlayer?.syncBadge();
    syncFilmActive(parts.filmTrack, index);
    centerFilmThumb(parts.filmTrack, index);
    if (panelSheet?.getTab() === 'comments') comments?.ensure(commentKey(photo));

    if (cachedOriginal || !photo.originalUrl || photo.originalUrl === photo.thumbUrl) {
        loader?.cancel();
        progressCard?.setImageProgress(false);
    } else {
        loader?.load(photo);
    }
    prefetchThumbNeighbors(photos, index);
    livePlayer?.maybeAutoPlay(photo, changed);
}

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
    if (!parts) build();
    const p = parts;
    if (!p) return;
    window.clearTimeout(closeTimer);
    closeTimer = 0;
    ambient?.reset();
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    isOpen = true;
    index = -1;
    layerIndex = 0;
    p.root.hidden = false;
    p.root.classList.add('is-open');
    p.root.classList.toggle('is-card-open', isDesktop());
    navIdle?.wake();
    panelSheet?.syncTabs();
    document.documentElement.classList.add('plb-open');
    stageTransform?.resetTransform(false);
    renderFilmTrack(p.filmTrack, photos, (i) => {
        if (i !== index) setPhoto(i, i > index ? 1 : -1, true);
    });
    setPhoto(Math.max(0, Math.min(list.length - 1, startIndex)), 1, false);
    panelSheet?.setTab('info');
    p.root.focus({ preventScroll: true });
    document.removeEventListener('astro:before-swap', resetPhotoLightbox);
    document.addEventListener('astro:before-swap', resetPhotoLightbox, { once: true });
}

export function closePhotoLightbox(): void {
    close();
}

export function resetPhotoLightbox(): void {
    window.clearTimeout(swapTimer);
    window.clearTimeout(closeTimer);
    window.clearTimeout(toastTimer);
    swapTimer = 0;
    closeTimer = 0;
    toastTimer = 0;
    document.removeEventListener('astro:before-swap', resetPhotoLightbox);
    livePlayer?.dispose();
    livePlayer = null;
    shareSheet?.destroy();
    shareSheet = null;
    zoomSlider?.destroy();
    zoomSlider = null;
    stageTransform?.dispose();
    stageTransform = null;
    navIdle?.stop();
    navIdle = null;
    lightboxAbort.abort();
    for (const tip of lightboxTips) tip.destroy();
    lightboxTips = [];
    loader?.cancel();
    loader = null;
    clearOriginalCache();
    clearVideoCache();
    comments?.destroy();
    comments = null;
    progressCard?.reset();
    progressCard = null;
    panelSheet?.resetTab();
    panelSheet = null;
    ambient = null;
    isOpen = false;
    photos = [];
    albumSelectHandler = null;
    tagSelectHandler = null;
    index = -1;
    layerIndex = 0;
    document.documentElement.classList.remove('plb-open');
    document.querySelectorAll('.plb').forEach((node) => node.remove());
    parts = null;
    lastFocus = null;
}
