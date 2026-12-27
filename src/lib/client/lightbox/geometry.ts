/**
 * 正文/随记图片灯箱（lightbox.ts）的纯几何、候选图与手势判定工具。
 *
 * 全部函数不读写模块级状态、不访问 DOM，供主控制器、手势模块与单测共用。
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

export type DragAxis = 'none' | 'x' | 'y';

export type PhotoMeta = {
    camera?: string;
    lens?: string;
    focalLength?: string;
    fNumber?: number | string;
    exposureTime?: string;
    iso?: number | string;
    dateTaken?: string;
    city?: string;
};

export const SCROLL_CLOSE = 48;
export const WHEEL_STEP_THRESHOLD = 55;
export const WHEEL_STEP_COOLDOWN_MS = 320;
export const WHEEL_IDLE_RESET_MS = 180;
export const SPINNER_DELAY_MS = 160;
export const OPEN_DURATION_MS = 280;
export const CLOSE_DURATION_MS = 230;
export const HD_FADE_MS = 220;
export const MAX_CACHED_URLS = 120;
export const FRAME_RADIUS_PX = 7.2;

export const EASE_SHEET = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

export const ZOOM_DOUBLE_CLICK_SCALE = 2.5;
export const DOUBLE_CLICK_WINDOW_MS = 230;
export const DOUBLE_TAP_WINDOW_MS = 280;
export const DOUBLE_TAP_DISTANCE_PX = 28;

export const DEFAULT_GROUP_SELECTOR =
    '.photo-grid, .memo-photo-stack, .tside-memo-photos, .memo-media, .ex-fp-row-media, .kg-gallery, .memo-content, .markdown';

export function safePrefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;
}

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

/** 移动端双轴手势轴向锁定：位移不足 8px 不锁轴；横向优势比 1.15 判定左右滑切图。 */
export function decideDragAxis(dx: number, dy: number, current: DragAxis): DragAxis {
    if (current !== 'none') return current;
    if (Math.hypot(dx, dy) < 8) return 'none';
    return Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
}

/** 横滑跟手位移：单图时阻尼 0.22，舞台不透明度恒为 1。 */
export function computeHorizontalDragTransform(dx: number, itemCount: number): string {
    const offsetX = itemCount > 1 ? dx : dx * 0.22;
    return `translate3d(${offsetX.toFixed(1)}px, 0, 0) scale(1)`;
}

/** 纵向下拉/上推跟手样式：最大缩小到 0.84，遮罩最低保留 0.18 不透明度。 */
export function computeVerticalDragVisual(dy: number): { transform: string; overlayOpacity: string } {
    const progress = Math.min(1, Math.abs(dy) / 360);
    const scale = Math.max(0.84, 1 - progress * 0.16);
    const overlayOpacity = Math.max(0.18, 1 - progress * 0.82);
    return {
        transform: `translate3d(0, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`,
        overlayOpacity: overlayOpacity.toFixed(3)
    };
}

/** 松手判定：横滑超过阈值（min(72, 视口宽 18%) 或速度 > 0.35 且位移 > 24）切图。 */
export function shouldTriggerHorizontalSwipe(dx: number, elapsedMs: number, viewportWidth: number): boolean {
    const threshold = Math.min(72, viewportWidth * 0.18);
    const velocity = Math.abs(dx) / Math.max(1, elapsedMs);
    return Math.abs(dx) >= threshold || (velocity > 0.35 && Math.abs(dx) > 24);
}

/** 松手判定：纵滑超过 76px 或速度 > 0.45 且位移 > 28 关闭灯箱。 */
export function shouldTriggerVerticalClose(dy: number, elapsedMs: number): boolean {
    const velocity = Math.abs(dy) / Math.max(1, elapsedMs);
    return Math.abs(dy) >= 76 || (velocity > 0.45 && Math.abs(dy) > 28);
}

/** 双击/双触判定：时间窗与触点距离均在阈值内。 */
export function isDoubleTap(lastTapAt: number, now: number, lastX: number, lastY: number, x: number, y: number): boolean {
    return now - lastTapAt <= DOUBLE_TAP_WINDOW_MS && Math.hypot(x - lastX, y - lastY) <= DOUBLE_TAP_DISTANCE_PX;
}

export function photoMetaOf(img: HTMLImageElement): PhotoMeta | null {
    const raw = img.getAttribute('data-photo-meta');
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as PhotoMeta;
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

export function metaRows(meta: PhotoMeta): Array<[string, string]> {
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
