/**
 * 站内图片灯箱（替代原 medium-zoom 运行时）。
 *
 * 三项核心体验设计：
 * 1. GPU 合成动效（FLIP）：外框始终按目标尺寸排版，开关全走 transform + clip-path，
 *    不再动画化 width/height/left/top，裁切缩略图也能无拉伸贴合原位展开与收回；
 *    打开期间隐藏页面原图，避免半透明遮罩下出现重影。
 * 2. 切换逻辑：带方向位移的零竞态切图、邻近大图静默预加载、桌面键盘（←/→/Home/End/Esc）
 *    与触控板横滑切图、移动端双轴锁定手势（左右滑切图、上下拖跟手关闭）。
 *    切图与横滑一路上舞台不透明度恒为 1，只走位移——半透明的舞台会让遮罩背后的
 *    页面缩略图透进大图，那是「图里出现黑色块」的真因。
 * 3. 加载过渡：按视口与 DPR 挑最合适清晰度，已缓存大图跳过磨砂与转圈直接显示；
 *    网络加载时先铺裁边磨砂缩略图，超过 160ms 才淡入转圈，decode() 完成后再淡入高清图，
 *    若真实宽高比与预估有偏差则平滑校准，大图失败时自动去模糊回退缩略图。
 */
export type LightboxOptions = {
    /** 同一组图片的容器选择器；命中最近的那个祖先即为一组 */
    groupSelector?: string;
    /** 可选：自定义高清图地址解析（公开图直返原图，私密图按需换短效签名 URL） */
    resolveHdUrl?: (source: HTMLImageElement) => string | undefined;
};

export type BoxRect = {
    width: number;
    height: number;
    left: number;
    top: number;
};

export type SourceRect = {
    width: number;
    height: number;
    left: number;
    top: number;
    right?: number;
    bottom?: number;
};

export type FlipGeometry = {
    transform: string;
    clipPath: string;
    scale: number;
};

export type CandidateResult = {
    url: string;
    width: number;
};

const DEFAULTS: Required<LightboxOptions> = {
    groupSelector: '.photo-grid, .memo-photo-stack, .tside-memo-photos, .memo-media, .ex-fp-row-media, .kg-gallery, .memo-content, .markdown',
    resolveHdUrl: () => undefined
};

type Parts = {
    root: HTMLDivElement;
    overlay: HTMLDivElement;
    stage: HTMLDivElement;
    frame: HTMLDivElement;
    img: HTMLImageElement;
    /** 磨砂占位层：大图没到之前用缩略图放大顶上 */
    thumb: HTMLImageElement;
    spinner: HTMLDivElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    count: HTMLDivElement;
    meta: HTMLDivElement;
};

const SCROLL_CLOSE = 48;
const WHEEL_STEP_THRESHOLD = 55;
const WHEEL_STEP_COOLDOWN_MS = 320;
const WHEEL_IDLE_RESET_MS = 180;
const SPINNER_DELAY_MS = 160;
const OPEN_DURATION_MS = 280;
const CLOSE_DURATION_MS = 230;
const HD_FADE_MS = 220;
const MAX_CACHED_URLS = 120;
const FRAME_RADIUS_PX = 7.2;

const EASE_SHEET = 'cubic-bezier(0.32, 0.72, 0, 1)';
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

const ARROW_PREV =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>';
const ARROW_NEXT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>';

let parts: Parts | null = null;
let items: HTMLImageElement[] = [];
let currentOptions: Required<LightboxOptions> = { ...DEFAULTS };
let index = 0;
let isOpen = false;
let currentBox: BoxRect = { width: 1, height: 1, left: 0, top: 0 };
let hiddenSource: HTMLImageElement | null = null;
let lastFocus: HTMLElement | null = null;

let hdToken = 0;
let closeTimer = 0;
let openFinishTimer = 0;
let spinnerTimer = 0;
let thumbHideTimer = 0;
let resizeRaf = 0;

// 桌面滚轮/触控板状态
let wheelYAccum = 0;
let wheelXAccum = 0;
let wheelResetTimer = 0;
let lastWheelStepAt = 0;

// 移动端双轴跟手拖拽状态
type DragAxis = 'none' | 'x' | 'y';
let dragAxis: DragAxis = 'none';
let dragStartX = 0;
let dragStartY = 0;
let dragLastX = 0;
let dragLastY = 0;
let dragStartAt = 0;
let dragActive = false;

// 双击/双击缩放与拖动查看状态（放大后不误触单击关闭，支持鼠标与触屏平移）
export const ZOOM_DOUBLE_CLICK_SCALE = 2.5;
const DOUBLE_CLICK_WINDOW_MS = 230;
const DOUBLE_TAP_WINDOW_MS = 280;
const DOUBLE_TAP_DISTANCE_PX = 28;
let zoomScale = 1;
let panX = 0;
let panY = 0;
let panActive = false;
let panPointerId = -1;
let panLastX = 0;
let panLastY = 0;
let panMoved = false;
let clickCloseTimer = 0;
let lastTapAt = 0;
let lastTapX = 0;
let lastTapY = 0;
let touchPanMode = false;

/** 将放大后的平移偏移限制在可视范围内，避免拖出空白或小图漂移。 */
export function clampPanOffset(offset: number, scaledSize: number, viewportSize: number): number {
    if (!Number.isFinite(offset) || !Number.isFinite(scaledSize) || !Number.isFinite(viewportSize)) return 0;
    const max = Math.max(0, (scaledSize - viewportSize) / 2);
    return Math.min(max, Math.max(-max, offset));
}

/** 计算以指针/触点为锚点缩放后的平移偏移，保证双击位置视觉不跳动。 */
export function computeZoomAnchorOffset(
    anchor: number,
    center: number,
    currentOffset: number,
    currentScale: number,
    nextScale: number
): number {
    if (!Number.isFinite(currentScale) || currentScale <= 0 || !Number.isFinite(nextScale) || nextScale <= 0) return 0;
    const ratio = nextScale / currentScale;
    return anchor - center - (anchor - center - currentOffset) * ratio;
}

function isZoomed(): boolean {
    return zoomScale > 1.01;
}

function clearClickCloseTimer() {
    if (clickCloseTimer) {
        window.clearTimeout(clickCloseTimer);
        clickCloseTimer = 0;
    }
}

function clampCurrentPan() {
    const vw = typeof window !== 'undefined' ? window.innerWidth : currentBox.width;
    const vh = typeof window !== 'undefined' ? window.innerHeight : currentBox.height;
    panX = clampPanOffset(panX, currentBox.width * zoomScale, vw);
    panY = clampPanOffset(panY, currentBox.height * zoomScale, vh);
}

function applyZoomTransform(animate: boolean) {
    if (!parts) return;
    const p = parts;
    const zoomed = isZoomed();
    p.root.classList.toggle('is-zoomed', zoomed);
    p.frame.style.transition = animate && !prefersReducedMotion() ? `transform 220ms ${EASE_OUT}` : 'none';
    p.frame.style.transform = zoomed
        ? `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${zoomScale.toFixed(4)})`
        : '';
}

function resetZoom(animate = false) {
    clearClickCloseTimer();
    zoomScale = 1;
    panX = 0;
    panY = 0;
    panActive = false;
    panPointerId = -1;
    panMoved = false;
    touchPanMode = false;
    if (parts) {
        parts.root.classList.remove('is-zoomed', 'is-panning');
        if (animate && !prefersReducedMotion()) {
            parts.frame.style.transition = `transform 220ms ${EASE_OUT}`;
            parts.frame.style.transform = 'translate3d(0, 0, 0) scale(1)';
            window.setTimeout(() => {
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
    const nextScale = ZOOM_DOUBLE_CLICK_SCALE;
    panX = computeZoomAnchorOffset(clientX, cx, panX, zoomScale, nextScale);
    panY = computeZoomAnchorOffset(clientY, cy, panY, zoomScale, nextScale);
    zoomScale = nextScale;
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
        // ignore
    }
}

// 已加载完成的高清图 URL 集合，切回旧图或预加载命中时跳过磨砂和转圈
const loadedUrls = new Set<string>();
const preloadingUrls = new Set<string>();

function rememberLoadedUrl(url: string) {
    if (!url) return;
    if (loadedUrls.has(url)) {
        loadedUrls.delete(url);
    } else if (loadedUrls.size >= MAX_CACHED_URLS) {
        const oldest = loadedUrls.values().next().value;
        if (oldest) loadedUrls.delete(oldest);
    }
    loadedUrls.add(url);
}

function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;
}

/**
 * 目标尺寸：宽度上限 = 大图自身宽度（避免把小图硬拉满屏糊），
 * 同时不超过视口 92% × 90%。
 */
export function fitBox(aspect: number, widthLimit: number, viewportWidth: number, viewportHeight: number): BoxRect {
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1.5;
    const vw = Math.max(viewportWidth, 1) * 0.92;
    const vh = Math.max(viewportHeight, 1) * 0.9;
    const maxW = Number.isFinite(widthLimit) && widthLimit > 0 ? widthLimit : vw;
    const width = Math.max(1, Math.min(maxW, vw, vh * safeAspect));
    const height = Math.max(1, width / safeAspect);
    return {
        width,
        height,
        left: (viewportWidth - width) / 2,
        top: (viewportHeight - height) / 2
    };
}

/** 从常见图片 CDN URL 中提取宽度提示 */
export function extractWidthHint(url: string): number {
    if (!url) return 0;
    const byCdnCgi = url.match(/(?:^|[,/?&%])width=(\d+)/i);
    if (byCdnCgi) return Number(byCdnCgi[1]);
    const byBang = url.match(/!(\d+)w(?:$|[?#])/i);
    if (byBang) return Number(byBang[1]);
    const byQueryW = url.match(/[?&]w=(\d+)/i);
    if (byQueryW) return Number(byQueryW[1]);
    const bySize = url.match(/(\d+)x(\d+)_q\d+/i);
    if (bySize) return Number(bySize[1]);
    return 0;
}

/**
 * 从 srcset 中按视口宽度与 DPR 选出最合适的高清候选：
 * 优先取「大于等于目标像素宽度」的最小候选（保证 Retina 屏清晰又不浪费流量），
 * 若所有候选都小于目标宽度，则取最大候选。
 */
export function selectBestCandidate(
    srcset: string | null,
    fallbackUrl: string,
    viewportWidth: number,
    devicePixelRatio = 1
): CandidateResult {
    if (!srcset) {
        return { url: fallbackUrl, width: extractWidthHint(fallbackUrl) };
    }
    const dpr = Math.min(Math.max(devicePixelRatio || 1, 1), 2);
    const targetWidth = Math.min(Math.max(viewportWidth, 1) * dpr, 2048);
    const candidates: CandidateResult[] = [];

    srcset.split(',').forEach((part) => {
        const tokens = part.trim().split(/\s+/);
        const url = tokens[0];
        const descriptor = tokens[1] || '';
        if (!url) return;
        let width = 0;
        if (descriptor.endsWith('w')) {
            width = Number(descriptor.slice(0, -1));
        } else if (descriptor.endsWith('x')) {
            const mult = Number(descriptor.slice(0, -1));
            if (Number.isFinite(mult) && mult > 0) {
                width = Math.round(Math.max(viewportWidth, 1) * mult);
            }
        } else {
            width = extractWidthHint(url);
        }
        if (Number.isFinite(width) && width > 0) {
            candidates.push({ url, width });
        }
    });

    if (!candidates.length) {
        return { url: fallbackUrl, width: extractWidthHint(fallbackUrl) };
    }

    candidates.sort((a, b) => a.width - b.width);
    const sufficient = candidates.find((item) => item.width >= targetWidth);
    return sufficient ?? candidates[candidates.length - 1];
}

/**
 * 计算共享元素 FLIP 初始/结束几何：
 * 使用等比 scale + 对称 clip-path inset，使被 object-fit: cover 裁切过的缩略图
 * 展开/收回时与原图位置、裁切框和圆角精确贴合，全程零拉伸、零重排。
 */
export function computeFlipTransform(sourceRect: SourceRect, targetBox: BoxRect, sourceRadiusPx = 0): FlipGeometry {
    const bw = Math.max(targetBox.width, 1);
    const bh = Math.max(targetBox.height, 1);
    const rw = Math.max(sourceRect.width, 1);
    const rh = Math.max(sourceRect.height, 1);

    const dx = sourceRect.left + rw / 2 - (targetBox.left + bw / 2);
    const dy = sourceRect.top + rh / 2 - (targetBox.top + bh / 2);
    const scale = Math.max(0.05, Math.max(rw / bw, rh / bh));

    const insetX = Math.max(0, (bw - rw / scale) / 2);
    const insetY = Math.max(0, (bh - rh / scale) / 2);
    const maxRadius = Math.min(bw, bh) / 2;
    const radius = Math.min(maxRadius, Math.max(0, sourceRadiusPx) / scale);

    return {
        transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`,
        clipPath: `inset(${insetY.toFixed(2)}px ${insetX.toFixed(2)}px ${insetY.toFixed(2)}px ${insetX.toFixed(2)}px round ${radius.toFixed(2)}px)`,
        scale
    };
}

/** 判断原缩略图当前是否仍在视口可见区域内（用于决定关闭时是回弹原位还是原地柔缩淡出） */
export function isRectVisibleInViewport(rect: SourceRect | null | undefined, viewportWidth: number, viewportHeight: number): boolean {
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const right = rect.right ?? rect.left + rect.width;
    const bottom = rect.bottom ?? rect.top + rect.height;
    return right > 0 && bottom > 0 && rect.left < viewportWidth && rect.top < viewportHeight;
}

function bestCandidate(img: HTMLImageElement): CandidateResult {
    const fallback = img.currentSrc || img.src;
    return selectBestCandidate(img.getAttribute('srcset'), fallback, window.innerWidth, window.devicePixelRatio || 1);
}

/** 高清图：优先自定义解析回调，其次 data-photo-hd，最后沿用 srcset 选优。 */
function hdUrlOf(img: HTMLImageElement): string {
    const resolved = currentOptions.resolveHdUrl(img);
    if (resolved) return resolved;
    const explicit = img.getAttribute('data-photo-hd');
    if (explicit) return explicit;
    const candidate = bestCandidate(img);
    return img.getAttribute('srcset') ? candidate.url : img.currentSrc || img.src;
}

type PhotoMeta = {
    camera?: string;
    lens?: string;
    focalLength?: string;
    fNumber?: number | string;
    exposureTime?: string;
    iso?: number | string;
    dateTaken?: string;
    city?: string;
};

function photoMetaOf(img: HTMLImageElement): PhotoMeta | null {
    const raw = img.getAttribute('data-photo-meta');
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as PhotoMeta;
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function metaRows(meta: PhotoMeta): Array<[string, string]> {
    const exif = (meta as PhotoMeta & { exif?: PhotoMeta }).exif || meta;
    const camera = [exif.camera, exif.lens].filter(Boolean).join(' · ');
    const settings = [
        exif.focalLength ? String(exif.focalLength) : '',
        exif.fNumber ? `f/${exif.fNumber}` : '',
        exif.exposureTime ? String(exif.exposureTime) : '',
        exif.iso ? `ISO ${exif.iso}` : ''
    ]
        .filter(Boolean)
        .join(' · ');
    const when = [exif.dateTaken, meta.city].filter(Boolean).join(' · ');
    return [
        ['相机', camera],
        ['参数', settings],
        ['时间', when]
    ].filter(([, value]) => Boolean(value)) as Array<[string, string]>;
}

function syncMeta() {
    if (!parts) return;
    const source = items[index];
    const meta = source ? photoMetaOf(source) : null;
    parts.meta.replaceChildren();
    if (!meta) {
        parts.meta.hidden = true;
        parts.meta.classList.remove('is-visible');
        return;
    }
    const rows = metaRows(meta);
    if (rows.length === 0) {
        parts.meta.hidden = true;
        parts.meta.classList.remove('is-visible');
        return;
    }
    for (const [label, value] of rows) {
        const row = document.createElement('div');
        row.className = 'lb-meta-row';
        const name = document.createElement('span');
        name.className = 'lb-meta-label';
        name.textContent = label;
        const text = document.createElement('span');
        text.className = 'lb-meta-value';
        text.textContent = value;
        row.append(name, text);
        parts.meta.append(row);
    }
    parts.meta.hidden = false;
    requestAnimationFrame(() => {
        if (!parts || !isOpen) return;
        parts.meta.classList.add('is-visible');
    });
}

function readAttrDimension(img: HTMLImageElement, attr: 'width' | 'height'): number {
    const raw = img.getAttribute(attr);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
}

function targetBoxOf(img: HTMLImageElement, overrideWidth?: number, overrideHeight?: number): BoxRect {
    const nw = overrideWidth || img.naturalWidth || readAttrDimension(img, 'width') || img.width || 1;
    const nh = overrideHeight || img.naturalHeight || readAttrDimension(img, 'height') || img.height || nw / 1.5;
    const aspect = nw / Math.max(nh, 1);
    const candidate = bestCandidate(img);
    const limit = overrideWidth || candidate.width || extractWidthHint(candidate.url) || nw;
    return fitBox(aspect, limit, window.innerWidth, window.innerHeight);
}

function setHiddenSource(source: HTMLImageElement | null) {
    if (hiddenSource === source) return;
    if (hiddenSource) {
        hiddenSource.removeAttribute('data-lb-source');
    }
    hiddenSource = source;
    if (hiddenSource) {
        hiddenSource.setAttribute('data-lb-source', 'hidden');
    }
}

function collectGroupItems(source: HTMLImageElement, groupSelector: string): HTMLImageElement[] {
    const container = source.closest(groupSelector);
    if (!container) return [source];
    const list = Array.from(container.querySelectorAll<HTMLImageElement>('img')).filter((img) => {
        if (img === source) return true;
        if (img.closest('.og-card, .lb')) return false;
        if (img.getAttribute('aria-hidden') === 'true' || img.hasAttribute('data-lb-ignore')) return false;
        if (img.closest('[hidden], .is-filtered-out')) return false;
        return Boolean(img.currentSrc || img.getAttribute('src'));
    });
    return list.includes(source) ? list : [source];
}

function clearLoadingTimers() {
    window.clearTimeout(spinnerTimer);
    window.clearTimeout(thumbHideTimer);
    spinnerTimer = 0;
    thumbHideTimer = 0;
}

function clearTransitionTimers() {
    window.clearTimeout(closeTimer);
    window.clearTimeout(openFinishTimer);
    closeTimer = 0;
    openFinishTimer = 0;
}

function applyFrameSize(box: BoxRect, animate = false) {
    if (!parts) return;
    currentBox = box;
    const p = parts;
    if (animate && !prefersReducedMotion()) {
        p.frame.style.transition = `width 220ms ${EASE_OUT}, height 220ms ${EASE_OUT}`;
    } else if (!animate) {
        p.frame.style.transition = 'none';
    }
    p.frame.style.width = `${box.width.toFixed(2)}px`;
    p.frame.style.height = `${box.height.toFixed(2)}px`;
    const blurPx = Math.min(7, Math.max(2, box.width / 160)).toFixed(1);
    p.thumb.style.setProperty('--lb-blur', `${blurPx}px`);
}

function resetStageTransform(animate: boolean) {
    if (!parts) return;
    const p = parts;
    p.stage.style.transition = animate && !prefersReducedMotion()
        ? `transform 220ms ${EASE_OUT}, opacity 200ms ease`
        : 'none';
    p.stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
    p.stage.style.opacity = '1';
    p.overlay.style.transition = animate && !prefersReducedMotion() ? 'opacity 200ms ease' : '';
    p.overlay.style.opacity = '';
    p.root.classList.remove('is-dragging');
}

function hideSpinner() {
    if (!parts) return;
    window.clearTimeout(spinnerTimer);
    spinnerTimer = 0;
    parts.spinner.classList.remove('is-visible');
    parts.spinner.hidden = true;
}

function scheduleSpinner(token: number) {
    if (!parts) return;
    window.clearTimeout(spinnerTimer);
    spinnerTimer = window.setTimeout(() => {
        if (token !== hdToken || !parts || !isOpen) return;
        parts.spinner.hidden = false;
        requestAnimationFrame(() => {
            if (token !== hdToken || !parts || !isOpen) return;
            parts.spinner.classList.add('is-visible');
        });
    }, SPINNER_DELAY_MS);
}

function build(): Parts {
    // 换页时 Astro 会整体替换 body，旧节点可能还留在内存里；先清掉任何游离的 .lb
    document.querySelectorAll('.lb').forEach((node) => node.remove());

    const root = document.createElement('div');
    root.className = 'lb';
    root.hidden = true;
    root.tabIndex = -1;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '图片查看');

    const overlay = document.createElement('div');
    overlay.className = 'lb-overlay';

    const stage = document.createElement('div');
    stage.className = 'lb-stage';

    const frame = document.createElement('div');
    frame.className = 'lb-frame';

    // 磨砂层垫在图片下面：缩略图放大后像素感很强，模糊掉当占位，大图解码后再淡出
    const thumb = document.createElement('img');
    thumb.className = 'lb-thumb';
    thumb.alt = '';
    thumb.setAttribute('aria-hidden', 'true');
    thumb.decoding = 'async';
    thumb.draggable = false;
    thumb.hidden = true;

    const img = document.createElement('img');
    img.className = 'lb-img';
    img.decoding = 'async';
    img.draggable = false;

    const spinner = document.createElement('div');
    spinner.className = 'lb-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    spinner.hidden = true;

    frame.append(thumb, img, spinner);
    stage.append(frame);

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'lb-nav is-prev';
    prev.setAttribute('aria-label', '上一张');
    prev.innerHTML = ARROW_PREV;

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'lb-nav is-next';
    next.setAttribute('aria-label', '下一张');
    next.innerHTML = ARROW_NEXT;

    const count = document.createElement('div');
    count.className = 'lb-count';
    count.setAttribute('aria-live', 'polite');

    const meta = document.createElement('div');
    meta.className = 'lb-meta';
    meta.hidden = true;
    meta.setAttribute('aria-live', 'polite');

    root.append(overlay, stage, prev, next, count, meta);
    document.body.appendChild(root);

    prev.addEventListener('click', (e) => {
        e.stopPropagation();
        step(-1);
    });
    next.addEventListener('click', (e) => {
        e.stopPropagation();
        step(1);
    });

    // 点遮罩关闭；点图片时延迟区分单击关闭与双击放大，放大态下单击不关闭
    overlay.addEventListener('click', () => close());
    frame.addEventListener('click', (e) => {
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
    });
    frame.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleZoomAt(e.clientX, e.clientY);
    });
    frame.addEventListener('pointerdown', onFramePointerDown);
    frame.addEventListener('pointermove', onFramePointerMove);
    frame.addEventListener('pointerup', onFramePointerUp);
    frame.addEventListener('pointercancel', onFramePointerUp);

    // 滚轮/触控板与移动端手势
    root.addEventListener('wheel', onWheel, { passive: true });
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('touchend', onTouchEnd, { passive: true });
    root.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return { root, overlay, stage, frame, img, thumb, spinner, prev, next, count, meta };
}

function syncNav() {
    if (!parts) return;
    const many = items.length > 1;
    parts.prev.hidden = !many;
    parts.next.hidden = !many;
    parts.count.hidden = !many;
    parts.count.textContent = many ? `${index + 1} / ${items.length}` : '';
}

function preloadIndex(targetIdx: number) {
    const source = items[targetIdx];
    if (!source) return;
    const url = hdUrlOf(source);
    const thumbSrc = source.currentSrc || source.src;
    if (!url || url === thumbSrc || loadedUrls.has(url) || preloadingUrls.has(url)) return;

    preloadingUrls.add(url);
    const pre = new Image();
    pre.decoding = 'async';
    pre.onload = () => {
        preloadingUrls.delete(url);
        rememberLoadedUrl(url);
    };
    pre.onerror = () => {
        preloadingUrls.delete(url);
    };
    pre.src = url;
}

function preloadNeighbors() {
    if (items.length < 2) return;
    preloadIndex((index + 1) % items.length);
    if (items.length > 2) {
        preloadIndex((index - 1 + items.length) % items.length);
    }
}

function revealHdImage(token: number, hdSrc: string, naturalWidth: number, naturalHeight: number, instant: boolean) {
    if (token !== hdToken || !parts || !isOpen) return;
    const p = parts;
    hideSpinner();

    // 若高清图真实宽高比与预估偏差超过 2%，平滑校准框体比例
    if (naturalWidth > 0 && naturalHeight > 0) {
        const expectedAspect = currentBox.width / Math.max(currentBox.height, 1);
        const actualAspect = naturalWidth / naturalHeight;
        if (Math.abs(actualAspect - expectedAspect) / expectedAspect > 0.02) {
            const refined = targetBoxOf(items[index], naturalWidth, naturalHeight);
            applyFrameSize(refined, !instant);
        }
    }

    p.img.alt = items[index]?.alt || '';
    if (p.img.getAttribute('src') !== hdSrc) {
        p.img.src = hdSrc;
    }

    if (instant || prefersReducedMotion()) {
        p.img.classList.add('is-instant', 'is-loaded');
        p.thumb.hidden = true;
        p.thumb.classList.remove('is-visible', 'is-clear');
        return;
    }

    p.img.classList.remove('is-instant');
    requestAnimationFrame(() => {
        if (token !== hdToken || !parts || !isOpen) return;
        p.img.classList.add('is-loaded');
        thumbHideTimer = window.setTimeout(() => {
            if (token !== hdToken || !parts) return;
            p.thumb.classList.remove('is-visible', 'is-clear');
            p.thumb.hidden = true;
        }, HD_FADE_MS + 20);
    });
}

/**
 * 加载当前项：
 * - 若高清图与缩略图相同或已命中缓存：直接解码呈现，不闪磨砂也不闪转圈；
 * - 否则先铺磨砂缩略图占位，160ms 后仍未完成才淡入转圈；
 * - 高清图下载并 decode() 完成后再淡入替换；失败时去掉缩略图模糊做优雅兜底。
 */
function loadCurrent() {
    if (!parts) return;
    const p = parts;
    const source = items[index];
    if (!source) return;

    syncMeta();
    const thumbSrc = source.currentSrc || source.src;
    const hdSrc = hdUrlOf(source);
    const token = ++hdToken;

    clearLoadingTimers();
    hideSpinner();
    p.img.classList.remove('is-loaded', 'is-instant');
    p.thumb.classList.remove('is-clear');

    if (!hdSrc || hdSrc === thumbSrc) {
        p.thumb.hidden = true;
        p.thumb.classList.remove('is-visible');
        revealHdImage(token, thumbSrc, source.naturalWidth, source.naturalHeight, true);
        preloadNeighbors();
        return;
    }

    const pre = new Image();
    pre.decoding = 'async';

    const finishLoad = () => {
        rememberLoadedUrl(hdSrc);
        const finalize = () => {
            if (token !== hdToken || !parts || !isOpen) return;
            const wasInstant = p.thumb.hidden;
            revealHdImage(token, hdSrc, pre.naturalWidth, pre.naturalHeight, wasInstant);
            preloadNeighbors();
        };
        if (typeof pre.decode === 'function') {
            pre.decode().then(finalize, finalize);
        } else {
            finalize();
        }
    };

    const handleError = () => {
        if (token !== hdToken || !parts || !isOpen) return;
        hideSpinner();
        // 大图加载失败：把磨砂层清晰化作为可查看兜底，不让用户一直看糊图
        if (thumbSrc) {
            if (p.thumb.getAttribute('src') !== thumbSrc) p.thumb.src = thumbSrc;
            p.thumb.hidden = false;
            p.thumb.classList.add('is-visible', 'is-clear');
        }
    };

    // 已知在缓存里时，直接走无闪烁快路径
    if (loadedUrls.has(hdSrc)) {
        p.thumb.hidden = true;
        p.thumb.classList.remove('is-visible');
        pre.onload = finishLoad;
        pre.onerror = handleError;
        pre.src = hdSrc;
        if (pre.complete && pre.naturalWidth > 0) {
            finishLoad();
        }
        return;
    }

    if (thumbSrc) {
        if (p.thumb.getAttribute('src') !== thumbSrc) p.thumb.src = thumbSrc;
        p.thumb.hidden = false;
        p.thumb.classList.add('is-visible');
    } else {
        p.thumb.hidden = true;
        p.thumb.classList.remove('is-visible');
    }

    pre.onload = finishLoad;
    pre.onerror = handleError;
    pre.src = hdSrc;

    // 浏览器磁盘/内存缓存里瞬间就绪时，跳过转圈并直接快切
    if (pre.complete && pre.naturalWidth > 0) {
        p.thumb.hidden = true;
        p.thumb.classList.remove('is-visible');
        finishLoad();
        return;
    }

    scheduleSpinner(token);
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
    syncNav();
    loadCurrent();

    if (prefersReducedMotion()) {
        resetStageTransform(false);
        return;
    }

    // 只做方向位移，不透明度始终为 1：舞台一旦半透明，画面背后的页面（包括随记卡片里
    // 那条缩略图）就会透过大图显出来，看着就是「图中出现黑色块状区域」。位移 + 轻微缩放
    // 已经足够表达方向，不需要靠降透明度。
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
 * 但模块里的 parts 还指着它，不重置的话下一次点击只会改到游离节点上，
 * 同时 html 上的 lb-open（锁滚动）也留了下来——表现就是"点图片卡住、刷新才好"。
 */
export function resetLightbox() {
    clearTransitionTimers();
    clearLoadingTimers();
    window.clearTimeout(wheelResetTimer);
    if (resizeRaf) {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
    }
    hdToken++;
    wheelYAccum = 0;
    wheelXAccum = 0;
    dragActive = false;
    dragAxis = 'none';
    lastTapAt = 0;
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
    document.documentElement.classList.remove('lb-open');
    lastFocus = null;
    if (previousParts) {
        previousParts.meta.hidden = true;
        previousParts.meta.classList.remove('is-visible');
        previousParts.meta.replaceChildren();
    }
}

export function openLightbox(source: HTMLImageElement, options: LightboxOptions = {}) {
    if (parts && !parts.root.isConnected) resetLightbox();

    const opts = { ...DEFAULTS, ...options };
    currentOptions = opts;
    items = collectGroupItems(source, opts.groupSelector);
    index = Math.max(items.indexOf(source), 0);

    if (!parts) parts = build();
    const p = parts;

    clearTransitionTimers();
    clearLoadingTimers();
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : source;
    wheelYAccum = 0;
    wheelXAccum = 0;
    dragActive = false;
    dragAxis = 'none';
    lastTapAt = 0;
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
    loadCurrent();
    syncNav();

    const reduced = prefersReducedMotion();
    if (!reduced && isRectVisibleInViewport(sourceRect, window.innerWidth, window.innerHeight)) {
        const flip = computeFlipTransform(sourceRect, box, sourceRadius);
        p.frame.style.transition = 'none';
        p.frame.style.transform = flip.transform;
        p.frame.style.clipPath = flip.clipPath;
        p.frame.style.opacity = '1';
        void p.frame.offsetWidth;

        requestAnimationFrame(() => {
            if (!parts || !isOpen) return;
            p.root.classList.add('is-open');
            p.frame.style.transition = `transform ${OPEN_DURATION_MS}ms ${EASE_SHEET}, clip-path ${OPEN_DURATION_MS}ms ${EASE_SHEET}`;
            p.frame.style.transform = 'translate3d(0, 0, 0) scale(1)';
            p.frame.style.clipPath = `inset(0px round ${FRAME_RADIUS_PX}px)`;

            openFinishTimer = window.setTimeout(() => {
                if (!parts || !isOpen) return;
                p.frame.style.transition = '';
                p.frame.style.transform = '';
                p.frame.style.clipPath = '';
            }, OPEN_DURATION_MS + 20);
        });
    } else {
        p.frame.style.transition = 'none';
        p.frame.style.transform = reduced ? 'none' : 'scale(0.95)';
        p.frame.style.clipPath = '';
        p.frame.style.opacity = reduced ? '1' : '0';
        void p.frame.offsetWidth;

        requestAnimationFrame(() => {
            if (!parts || !isOpen) return;
            p.root.classList.add('is-open');
            p.frame.style.transition = reduced ? 'none' : `transform 200ms ${EASE_OUT}, opacity 180ms ease`;
            p.frame.style.transform = 'scale(1)';
            p.frame.style.opacity = '1';
        });
    }

    p.root.focus({ preventScroll: true });
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('astro:before-swap', resetLightbox, { once: true });
}

function onWheel(event: WheelEvent) {
    if (!isOpen || isZoomed()) return;
    window.clearTimeout(wheelResetTimer);
    wheelResetTimer = window.setTimeout(() => {
        wheelYAccum = 0;
        wheelXAccum = 0;
    }, WHEEL_IDLE_RESET_MS);

    const absX = Math.abs(event.deltaX);
    const absY = Math.abs(event.deltaY);

    // 触控板明显横向滑动：多图时切图（带冷却防连跳）
    if (items.length > 1 && absX > absY * 1.5 && absX > 4) {
        const now = performance.now();
        if (now - lastWheelStepAt < WHEEL_STEP_COOLDOWN_MS) return;
        wheelXAccum += event.deltaX;
        if (Math.abs(wheelXAccum) >= WHEEL_STEP_THRESHOLD) {
            const dir = wheelXAccum > 0 ? 1 : -1;
            wheelXAccum = 0;
            wheelYAccum = 0;
            lastWheelStepAt = now;
            step(dir);
        }
        return;
    }

    wheelYAccum += absY;
    if (wheelYAccum >= SCROLL_CLOSE) {
        wheelYAccum = 0;
        wheelXAccum = 0;
        close();
    }
}

function onTouchStart(event: TouchEvent) {
    if (!isOpen || event.touches.length !== 1) {
        dragActive = false;
        dragAxis = 'none';
        touchPanMode = false;
        return;
    }
    const touch = event.touches[0];
    dragActive = true;
    dragAxis = 'none';
    touchPanMode = isZoomed();
    dragStartX = touch.clientX;
    dragStartY = touch.clientY;
    dragLastX = touch.clientX;
    dragLastY = touch.clientY;
    dragStartAt = performance.now();
    if (touchPanMode && parts) {
        parts.root.classList.add('is-panning');
        parts.frame.style.transition = 'none';
    }
}

function onTouchMove(event: TouchEvent) {
    if (!isOpen || !parts || !dragActive) return;
    if (event.touches.length !== 1) {
        dragActive = false;
        dragAxis = 'none';
        touchPanMode = false;
        parts.root.classList.remove('is-panning');
        if (!isZoomed()) resetStageTransform(true);
        return;
    }

    const touch = event.touches[0];
    if (touchPanMode && isZoomed()) {
        if (event.cancelable) event.preventDefault();
        const stepDx = touch.clientX - dragLastX;
        const stepDy = touch.clientY - dragLastY;
        dragLastX = touch.clientX;
        dragLastY = touch.clientY;
        if (Math.hypot(touch.clientX - dragStartX, touch.clientY - dragStartY) > 6) {
            dragAxis = 'x';
        }
        panX += stepDx;
        panY += stepDy;
        clampCurrentPan();
        applyZoomTransform(false);
        return;
    }

    const dx = touch.clientX - dragStartX;
    const dy = touch.clientY - dragStartY;
    dragLastX = touch.clientX;
    dragLastY = touch.clientY;

    if (dragAxis === 'none') {
        if (Math.hypot(dx, dy) < 8) return;
        dragAxis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
        parts.root.classList.add('is-dragging');
        parts.stage.style.transition = 'none';
        parts.overlay.style.transition = 'none';
    }

    if (event.cancelable) event.preventDefault();

    if (dragAxis === 'x') {
        // 横滑也只做位移，舞台不透明度恒为 1：一旦压暗，84% 遮罩后面的随记缩略图就会
        // 透进大图，看着是「图中出现黑色块」。跟手位移本身已经足够表达「正在翻页」。
        const offsetX = items.length > 1 ? dx : dx * 0.22;
        parts.stage.style.transform = `translate3d(${offsetX.toFixed(1)}px, 0, 0) scale(1)`;
        parts.stage.style.opacity = '1';
    } else {
        const progress = Math.min(1, Math.abs(dy) / 360);
        const scale = Math.max(0.84, 1 - progress * 0.16);
        const overlayOpacity = Math.max(0.18, 1 - progress * 0.82);
        parts.stage.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
        parts.overlay.style.opacity = overlayOpacity.toFixed(3);
    }
}

function onTouchEnd(event: TouchEvent) {
    if (!isOpen || !parts || !dragActive) return;
    dragActive = false;
    const axis = dragAxis;
    dragAxis = 'none';
    const wasTouchPan = touchPanMode;
    touchPanMode = false;
    parts.root.classList.remove('is-panning');

    if (axis === 'none') {
        const touch = event.changedTouches[0];
        if (touch && (event.target as HTMLElement | null)?.closest('.lb-frame')) {
            const now = performance.now();
            if (now - lastTapAt <= DOUBLE_TAP_WINDOW_MS && Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY) <= DOUBLE_TAP_DISTANCE_PX) {
                lastTapAt = 0;
                panMoved = true;
                toggleZoomAt(touch.clientX, touch.clientY);
                return;
            }
            lastTapAt = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
        }
        return;
    }

    if (wasTouchPan) return;

    const dx = dragLastX - dragStartX;
    const dy = dragLastY - dragStartY;
    const elapsed = Math.max(1, performance.now() - dragStartAt);

    if (axis === 'x' && items.length > 1) {
        const threshold = Math.min(72, window.innerWidth * 0.18);
        const velocity = Math.abs(dx) / elapsed;
        if (Math.abs(dx) >= threshold || (velocity > 0.35 && Math.abs(dx) > 24)) {
            step(dx < 0 ? 1 : -1, { fromDrag: true });
            return;
        }
    } else if (axis === 'y') {
        const velocity = Math.abs(dy) / elapsed;
        if (Math.abs(dy) >= 76 || (velocity > 0.45 && Math.abs(dy) > 28)) {
            close({ dragY: dy });
            return;
        }
    }

    resetStageTransform(true);
}

function onTouchCancel() {
    if (!dragActive) return;
    dragActive = false;
    dragAxis = 'none';
    const wasTouchPan = touchPanMode;
    touchPanMode = false;
    parts?.root.classList.remove('is-panning');
    if (!wasTouchPan) resetStageTransform(true);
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

export function close(options: { dragY?: number } = {}) {
    if (!parts || !isOpen) return;
    const p = parts;
    const source = items[index];
    isOpen = false;
    dragActive = false;
    dragAxis = 'none';
    wheelYAccum = 0;
    wheelXAccum = 0;
    hdToken++;
    clearClickCloseTimer();
    zoomScale = 1;
    panX = 0;
    panY = 0;
    panActive = false;
    panPointerId = -1;
    panMoved = false;
    touchPanMode = false;
    lastTapAt = 0;

    clearTransitionTimers();
    clearLoadingTimers();
    hideSpinner();
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('resize', onResize);
    document.documentElement.classList.remove('lb-open');

    p.root.classList.remove('is-open', 'is-dragging', 'is-zoomed', 'is-panning');
    p.root.classList.add('is-closing');
    p.overlay.style.transition = '';
    p.overlay.style.opacity = '';

    const reduced = prefersReducedMotion();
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
        setHiddenSource(null);
        if (!parts) return;
        p.root.hidden = true;
        p.root.classList.remove('is-closing');
        p.frame.style.transition = '';
        p.frame.style.transform = '';
        p.frame.style.clipPath = '';
        p.frame.style.opacity = '';
        resetStageTransform(false);
        p.img.classList.remove('is-loaded', 'is-instant');
        p.img.removeAttribute('src');
        p.thumb.hidden = true;
        p.thumb.classList.remove('is-visible', 'is-clear');
        p.thumb.removeAttribute('src');
        p.meta.hidden = true;
        p.meta.classList.remove('is-visible');
        p.meta.replaceChildren();
    }, duration);

    lastFocus?.focus?.({ preventScroll: true });
    lastFocus = null;
}

export function isLightboxOpen() {
    return isOpen;
}
