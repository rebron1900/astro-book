/**
 * 正文/随记图片灯箱主控制器：装配 DOM、管理单例打开/关闭状态、FLIP 展开收回、
 * 缩放平移、切图与键盘/窗口监听生命周期。
 *
 * 纯几何在 geometry.ts，DOM 构建在 post-dom.ts，高清加载过渡在 image-transition.ts，
 * 滚轮与触控手势在 gestures.ts。本模块不依赖相册沉浸灯箱（photo-lightbox.ts）。
 */
import {
    CLOSE_DURATION_MS,
    DOUBLE_CLICK_WINDOW_MS,
    EASE_OUT,
    EASE_SHEET,
    FRAME_RADIUS_PX,
    ZOOM_DOUBLE_CLICK_SCALE,
    clampPanOffset,
    computeFlipTransform,
    computeZoomAnchorOffset,
    isRectVisibleInViewport,
    safePrefersReducedMotion,
    type BoxRect,
    type LightboxOptions
} from './geometry';
import { createImageTransition, type ImageTransitionController } from './image-transition';
import { createGestureController, type GestureController } from './gestures';
import {
    DEFAULTS,
    applyFrameSize as applyFrameSizeDom,
    applyOpenAnimation,
    buildParts,
    collectGroupItems,
    resetStageTransform as resetStageTransformDom,
    setHiddenSource as updateHiddenSource,
    syncMeta,
    targetBoxOf,
    type Parts
} from './post-dom';

let parts: Parts | null = null;
let items: HTMLImageElement[] = [];
let currentOptions: Required<LightboxOptions> = { ...DEFAULTS };
let index = 0;
let isOpen = false;
let currentBox: BoxRect = { width: 1, height: 1, left: 0, top: 0 };
let hiddenSource: HTMLImageElement | null = null;
let lastFocus: HTMLElement | null = null;

let closeTimer = 0;
let openFinishTimer = 0;
let zoomResetTimer = 0;
let resizeRaf = 0;

// 双击/双击缩放与拖动查看状态（放大后不误触单击关闭，支持鼠标与触屏平移）
let zoomScale = 1;
let panX = 0;
let panY = 0;
let panActive = false;
let panPointerId = -1;
let panLastX = 0;
let panLastY = 0;
let panMoved = false;
let clickCloseTimer = 0;

let imageTransition: ImageTransitionController | null = null;
let gestures: GestureController | null = null;

function isZoomed(): boolean {
    return zoomScale > 1.01;
}

function clearClickCloseTimer() {
    if (clickCloseTimer) {
        window.clearTimeout(clickCloseTimer);
        clickCloseTimer = 0;
    }
}

function clearTransitionTimers() {
    window.clearTimeout(closeTimer);
    window.clearTimeout(openFinishTimer);
    window.clearTimeout(zoomResetTimer);
    closeTimer = 0;
    openFinishTimer = 0;
    zoomResetTimer = 0;
}

function clampCurrentPan() {
    const vw = typeof window !== 'undefined' ? window.innerWidth : currentBox.width;
    const vh = typeof window !== 'undefined' ? window.innerHeight : currentBox.height;
    panX = clampPanOffset(panX, currentBox.width * zoomScale, vw);
    panY = clampPanOffset(panY, currentBox.height * zoomScale, vh);
}

function applyZoomTransform(animate: boolean) {
    if (!parts) return;
    const zoomed = isZoomed();
    parts.root.classList.toggle('is-zoomed', zoomed);
    parts.frame.style.transition = animate && !safePrefersReducedMotion() ? `transform 220ms ${EASE_OUT}` : 'none';
    parts.frame.style.transform = zoomed
        ? `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${zoomScale.toFixed(4)})`
        : '';
}

function resetZoom(animate = false) {
    clearClickCloseTimer();
    window.clearTimeout(zoomResetTimer);
    zoomResetTimer = 0;
    zoomScale = 1;
    panX = 0;
    panY = 0;
    panActive = false;
    panPointerId = -1;
    panMoved = false;
    if (parts) {
        parts.root.classList.remove('is-zoomed', 'is-panning');
        if (animate && !safePrefersReducedMotion()) {
            parts.frame.style.transition = `transform 220ms ${EASE_OUT}`;
            parts.frame.style.transform = 'translate3d(0, 0, 0) scale(1)';
            zoomResetTimer = window.setTimeout(() => {
                zoomResetTimer = 0;
                if (!isZoomed() && parts) {
                    parts.frame.style.transition = '';
                    parts.frame.style.transform = '';
                }
            }, 240);
        } else {
            parts.frame.style.transition = '';
            parts.frame.style.transform = '';
        }
    }
}

function toggleZoomAt(clientX: number, clientY: number) {
    if (!parts || !isOpen) return;
    clearClickCloseTimer();
    if (isZoomed()) {
        resetZoom(true);
        return;
    }
    const cx = currentBox.left + currentBox.width / 2;
    const cy = currentBox.top + currentBox.height / 2;
    panX = computeZoomAnchorOffset(clientX, cx, panX, zoomScale, ZOOM_DOUBLE_CLICK_SCALE);
    panY = computeZoomAnchorOffset(clientY, cy, panY, zoomScale, ZOOM_DOUBLE_CLICK_SCALE);
    zoomScale = ZOOM_DOUBLE_CLICK_SCALE;
    clampCurrentPan();
    applyZoomTransform(true);
}

function onFramePointerDown(event: PointerEvent) {
    if (!isOpen || !parts || event.pointerType !== 'mouse' || event.button !== 0 || !isZoomed()) return;
    event.preventDefault();
    event.stopPropagation();
    panActive = true;
    panPointerId = event.pointerId;
    panLastX = event.clientX;
    panLastY = event.clientY;
    panMoved = false;
    parts.root.classList.add('is-panning');
    parts.frame.style.transition = 'none';
    try {
        parts.frame.setPointerCapture(event.pointerId);
    } catch {
        // 合成事件/边界情况下拿不到捕获时仍可正常拖动
    }
}

function onFramePointerMove(event: PointerEvent) {
    if (!panActive || event.pointerId !== panPointerId || !parts || !isZoomed()) return;
    const dx = event.clientX - panLastX;
    const dy = event.clientY - panLastY;
    panLastX = event.clientX;
    panLastY = event.clientY;
    if (Math.hypot(dx, dy) > 0) panMoved = true;
    panX += dx;
    panY += dy;
    clampCurrentPan();
    applyZoomTransform(false);
}

function onFramePointerUp(event: PointerEvent) {
    if (!panActive || event.pointerId !== panPointerId) return;
    panActive = false;
    panPointerId = -1;
    parts?.root.classList.remove('is-panning');
    try {
        parts?.frame.releasePointerCapture(event.pointerId);
    } catch {
        // 边界情况下忽略释放失败
    }
}

function setHiddenSource(next: HTMLImageElement | null) {
    hiddenSource = updateHiddenSource(hiddenSource, next);
}

function applyFrameSize(box: BoxRect, animate = false) {
    currentBox = applyFrameSizeDom(parts, box, currentBox, animate);
}

function resetStageTransform(animate: boolean) {
    resetStageTransformDom(parts, animate);
}

function syncNav() {
    if (!parts) return;
    const many = items.length > 1;
    parts.prev.hidden = !many;
    parts.next.hidden = !many;
    parts.count.hidden = !many;
    parts.count.textContent = many ? `${index + 1} / ${items.length}` : '';
}

function build(): Parts {
    const built = buildParts({
        onPrev: () => step(-1),
        onNext: () => step(1),
        onOverlayClick: () => close(),
        onFrameClick: (e) => {
            e.stopPropagation();
            if (panMoved) {
                panMoved = false;
                return;
            }
            if (isZoomed()) return;
            clearClickCloseTimer();
            clickCloseTimer = window.setTimeout(() => {
                clickCloseTimer = 0;
                if (isOpen && !isZoomed()) close();
            }, DOUBLE_CLICK_WINDOW_MS);
        },
        onFrameDblClick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleZoomAt(e.clientX, e.clientY);
        },
        onFramePointerDown,
        onFramePointerMove,
        onFramePointerUp
    });
    gestures?.attach(built.root);
    return built;
}

function step(delta: number, options: { fromDrag?: boolean } = {}) {
    if (!parts || !isOpen || items.length < 2) return;
    const p = parts;
    const nextIndex = (index + delta + items.length) % items.length;
    if (nextIndex === index) return;

    index = nextIndex;
    clearTransitionTimers();
    resetZoom(false);

    const nextSource = items[index];
    setHiddenSource(nextSource);

    // 切图立即更新目标尺寸和导航计数，不黑屏等待
    p.frame.style.transition = 'none';
    p.frame.style.transform = '';
    p.frame.style.clipPath = '';
    applyFrameSize(targetBoxOf(nextSource), false);
    loadCurrentWithMeta();
    syncNav();

    if (safePrefersReducedMotion()) {
        resetStageTransform(false);
        return;
    }

    // 只做方向位移，不透明度始终为 1：舞台半透明会让背后的页面缩略图透进大图
    const enterOffset = (delta > 0 ? 1 : -1) * (options.fromDrag ? 56 : 30);
    p.stage.style.transition = 'none';
    p.stage.style.transform = `translate3d(${enterOffset}px, 0, 0) scale(0.985)`;
    p.stage.style.opacity = '1';
    p.overlay.style.opacity = '';
    p.root.classList.remove('is-dragging');
    void p.stage.offsetWidth;

    p.stage.style.transition = `transform 220ms ${EASE_OUT}`;
    p.stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
}

function jumpTo(targetIndex: number) {
    if (!parts || !isOpen || items.length < 2) return;
    const clamped = Math.max(0, Math.min(items.length - 1, targetIndex));
    if (clamped === index) return;
    const delta = clamped > index ? 1 : -1;
    index = (clamped - delta + items.length) % items.length;
    step(delta);
}

function onResize() {
    if (!isOpen || !parts || resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (!isOpen || !parts) return;
        const source = items[index];
        if (!source) return;
        const naturalW = parts.img.classList.contains('is-loaded') ? parts.img.naturalWidth : 0;
        const naturalH = parts.img.classList.contains('is-loaded') ? parts.img.naturalHeight : 0;
        applyFrameSize(targetBoxOf(source, naturalW || undefined, naturalH || undefined), false);
        if (isZoomed()) {
            clampCurrentPan();
            applyZoomTransform(false);
        }
    });
}

function onKeydown(event: KeyboardEvent) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        close();
    } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
    } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
    } else if (event.key === 'Home' && items.length > 1) {
        event.preventDefault();
        jumpTo(0);
    } else if (event.key === 'End' && items.length > 1) {
        event.preventDefault();
        jumpTo(items.length - 1);
    }
}

/**
 * 仅在节点已从 DOM 脱离（例如 SPA 换页后）时清理旧引用，
 * 避免无限滚动增量绑定图片时误杀正在打开的灯箱。
 */
export function cleanupDetachedLightbox() {
    if (parts && !parts.root.isConnected) {
        resetLightbox();
    }
}

/**
 * 重置：换页（ClientRouter）时调用。上一页的 .lb 节点会被 body 替换掉，
 * 同时清理 html 上的 lb-open（锁滚动）、原图隐藏标记、定时器与全局监听。
 */
export function resetLightbox() {
    clearTransitionTimers();
    imageTransition?.clearLoadingTimers();
    gestures?.reset();
    if (resizeRaf) {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
    }
    imageTransition?.invalidate();
    resetZoom(false);
    setHiddenSource(null);
    document.querySelectorAll('.lb').forEach((node) => node.remove());
    const previousParts = parts;
    parts = null;
    items = [];
    index = 0;
    isOpen = false;
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('astro:before-swap', resetLightbox);
    document.documentElement.classList.remove('lb-open');
    lastFocus = null;
    if (previousParts) {
        previousParts.meta.hidden = true;
        previousParts.meta.classList.remove('is-visible');
        previousParts.meta.replaceChildren();
    }
}

function loadCurrentWithMeta() {
    syncMeta(parts, items[index], isOpen);
    imageTransition?.loadCurrent();
}

export function openLightbox(source: HTMLImageElement, options: LightboxOptions = {}) {
    ensureSubControllers();
    if (parts && !parts.root.isConnected) resetLightbox();

    const opts = { ...DEFAULTS, ...options };
    currentOptions = opts;
    items = collectGroupItems(source, opts.groupSelector);
    index = Math.max(items.indexOf(source), 0);

    if (!parts) parts = build();
    const p = parts;

    clearTransitionTimers();
    imageTransition?.clearLoadingTimers();
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : source;
    gestures?.reset();
    resetZoom(false);

    const sourceRect = source.getBoundingClientRect();
    const sourceRadius = parseFloat(window.getComputedStyle(source).borderRadius) || 0;
    const box = targetBoxOf(source);

    p.root.classList.remove('is-open', 'is-closing', 'is-dragging');
    p.root.hidden = false;
    isOpen = true;
    document.documentElement.classList.add('lb-open');
    setHiddenSource(source);

    resetStageTransform(false);
    applyFrameSize(box, false);
    loadCurrentWithMeta();
    syncNav();

    applyOpenAnimation(p, source, box, sourceRect, sourceRadius, () => isOpen && parts === p, (timer) => {
        openFinishTimer = timer;
    });

    p.root.focus({ preventScroll: true });
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', onResize, { passive: true });
    document.removeEventListener('astro:before-swap', resetLightbox);
    document.addEventListener('astro:before-swap', resetLightbox, { once: true });
}

export function close(options: { dragY?: number } = {}) {
    if (!parts || !isOpen) return;
    const p = parts;
    const source = items[index];
    isOpen = false;
    gestures?.reset();
    imageTransition?.invalidate();
    clearClickCloseTimer();
    resetZoom(false);

    clearTransitionTimers();
    imageTransition?.clearLoadingTimers();
    imageTransition?.hideSpinner();
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('astro:before-swap', resetLightbox);
    document.documentElement.classList.remove('lb-open');

    p.root.classList.remove('is-open', 'is-dragging', 'is-zoomed', 'is-panning');
    p.root.classList.add('is-closing');
    p.overlay.style.transition = '';
    p.overlay.style.opacity = '';

    const reduced = safePrefersReducedMotion();
    const rect = source?.getBoundingClientRect();
    const canFlipBack =
        !reduced &&
        options.dragY === undefined &&
        isRectVisibleInViewport(rect, window.innerWidth, window.innerHeight);

    if (canFlipBack && rect && source) {
        const sourceRadius = parseFloat(window.getComputedStyle(source).borderRadius) || 0;
        const flip = computeFlipTransform(rect, currentBox, sourceRadius);
        p.frame.style.transition = 'none';
        p.frame.style.clipPath = `inset(0px round ${FRAME_RADIUS_PX}px)`;
        void p.frame.offsetWidth;

        p.frame.style.transition = `transform ${CLOSE_DURATION_MS}ms ${EASE_SHEET}, clip-path ${CLOSE_DURATION_MS}ms ${EASE_SHEET}`;
        p.frame.style.transform = flip.transform;
        p.frame.style.clipPath = flip.clipPath;
    } else if (!reduced && options.dragY !== undefined) {
        const dir = options.dragY >= 0 ? 1 : -1;
        const exitY = options.dragY + dir * 90;
        p.stage.style.transition = `transform ${CLOSE_DURATION_MS}ms ${EASE_OUT}, opacity ${CLOSE_DURATION_MS - 30}ms ease`;
        p.stage.style.transform = `translate3d(0, ${exitY.toFixed(1)}px, 0) scale(0.86)`;
        p.stage.style.opacity = '0';
    } else {
        p.frame.style.transition = reduced ? 'none' : `transform 190ms ${EASE_OUT}, opacity 170ms ease`;
        p.frame.style.transform = reduced ? 'none' : 'scale(0.93)';
        p.frame.style.opacity = '0';
    }

    const duration = reduced ? 0 : CLOSE_DURATION_MS;
    closeTimer = window.setTimeout(() => {
        closeTimer = 0;
        setHiddenSource(null);
        if (!parts) return;
        p.root.hidden = true;
        p.root.classList.remove('is-closing');
        p.frame.style.transition = '';
        p.frame.style.transform = '';
        p.frame.style.clipPath = '';
        p.frame.style.opacity = '';
        resetStageTransform(false);
        imageTransition?.resetVisuals();
    }, duration);

    lastFocus?.focus?.({ preventScroll: true });
    lastFocus = null;
}

export function isLightboxOpen() {
    return isOpen;
}

// 模块内首次调用前创建与状态绑定的子控制器（不在顶层访问 window/document）。
function ensureSubControllers(): void {
    if (imageTransition && gestures) return;
    imageTransition = createImageTransition({
        getParts: () => parts,
        isOpen: () => isOpen,
        getIndex: () => index,
        getItems: () => items,
        getOptions: () => currentOptions,
        getCurrentBox: () => currentBox,
        applyBox: (box, animate) => applyFrameSize(box, animate)
    });
    gestures = createGestureController({
        getParts: () => parts,
        isOpen: () => isOpen,
        getItemsLength: () => items.length,
        isZoomed,
        isPanMoved: () => panMoved,
        setPanMoved: (value) => {
            panMoved = value;
        },
        onStep: (delta, opts) => step(delta, opts),
        onClose: (opts) => close(opts),
        onToggleZoom: (x, y) => toggleZoomAt(x, y),
        onPanBy: (dx, dy) => {
            panX += dx;
            panY += dy;
            clampCurrentPan();
            applyZoomTransform(false);
        },
        resetStageTransform
    });
}


