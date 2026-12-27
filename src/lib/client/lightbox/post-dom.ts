/**
 * 正文图片灯箱的 DOM 构建、目标尺寸、原图隐藏标记与 EXIF 信息渲染。
 * 只操作传入的节点与显式回调，不持有打开状态。
 */
import {
    EASE_OUT,
    EASE_SHEET,
    FRAME_RADIUS_PX,
    OPEN_DURATION_MS,
    computeFlipTransform,
    extractWidthHint,
    fitBox,
    isRectVisibleInViewport,
    metaRows,
    photoMetaOf,
    safePrefersReducedMotion,
    selectBestCandidate,
    type BoxRect,
    type CandidateResult,
    type LightboxOptions,
    type SourceRect
} from './geometry';

export type Parts = {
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

export const DEFAULTS: Required<LightboxOptions> = {
    groupSelector:
        '.photo-grid, .memo-photo-stack, .tside-memo-photos, .memo-media, .ex-fp-row-media, .kg-gallery, .memo-content, .markdown',
    resolveHdUrl: () => undefined
};

const ARROW_PREV =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>';
const ARROW_NEXT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>';

export function bestCandidate(img: HTMLImageElement): CandidateResult {
    const fallback = img.currentSrc || img.src;
    return selectBestCandidate(img.getAttribute('srcset'), fallback, window.innerWidth, window.devicePixelRatio || 1);
}

/** 高清图：优先自定义解析回调，其次 data-photo-hd，最后沿用 srcset 选优。 */
export function hdUrlOf(img: HTMLImageElement, options: Required<LightboxOptions>): string {
    const resolved = options.resolveHdUrl(img);
    if (resolved) return resolved;
    const explicit = img.getAttribute('data-photo-hd');
    if (explicit) return explicit;
    const candidate = bestCandidate(img);
    return img.getAttribute('srcset') ? candidate.url : img.currentSrc || img.src;
}

export function readAttrDimension(img: HTMLImageElement, attr: 'width' | 'height'): number {
    const raw = img.getAttribute(attr);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num > 0 ? num : 0;
}

export function targetBoxOf(
    img: HTMLImageElement,
    overrideWidth?: number,
    overrideHeight?: number
): BoxRect {
    const nw = overrideWidth || img.naturalWidth || readAttrDimension(img, 'width') || img.width || 1;
    const nh = overrideHeight || img.naturalHeight || readAttrDimension(img, 'height') || img.height || nw / 1.5;
    const aspect = nw / Math.max(nh, 1);
    const candidate = bestCandidate(img);
    const limit = overrideWidth || candidate.width || extractWidthHint(candidate.url) || nw;
    return fitBox(aspect, limit, window.innerWidth, window.innerHeight);
}

export function setHiddenSource(current: HTMLImageElement | null, next: HTMLImageElement | null): HTMLImageElement | null {
    if (current === next) return current;
    if (current) {
        current.removeAttribute('data-lb-source');
    }
    if (next) {
        next.setAttribute('data-lb-source', 'hidden');
    }
    return next;
}

export function collectGroupItems(source: HTMLImageElement, groupSelector: string): HTMLImageElement[] {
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

export function syncMeta(parts: Parts | null, source: HTMLImageElement | undefined, isOpen: boolean): void {
    if (!parts) return;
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

export function applyFrameSize(
    parts: Parts | null,
    box: BoxRect,
    currentBox: BoxRect,
    animate: boolean
): BoxRect {
    if (!parts) return currentBox;
    const p = parts;
    if (animate && !safePrefersReducedMotion()) {
        p.frame.style.transition = `width 220ms ${EASE_OUT}, height 220ms ${EASE_OUT}`;
    } else if (!animate) {
        p.frame.style.transition = 'none';
    }
    p.frame.style.width = `${box.width.toFixed(2)}px`;
    p.frame.style.height = `${box.height.toFixed(2)}px`;
    const blurPx = Math.min(7, Math.max(2, box.width / 160)).toFixed(1);
    p.thumb.style.setProperty('--lb-blur', `${blurPx}px`);
    return box;
}

export function resetStageTransform(parts: Parts | null, animate: boolean): void {
    if (!parts) return;
    const p = parts;
    p.stage.style.transition =
        animate && !safePrefersReducedMotion() ? `transform 220ms ${EASE_OUT}, opacity 200ms ease` : 'none';
    p.stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
    p.stage.style.opacity = '1';
    p.overlay.style.transition = animate && !safePrefersReducedMotion() ? 'opacity 200ms ease' : '';
    p.overlay.style.opacity = '';
    p.root.classList.remove('is-dragging');
}

export type BuildCallbacks = {
    onPrev: () => void;
    onNext: () => void;
    onOverlayClick: () => void;
    onFrameClick: (event: MouseEvent) => void;
    onFrameDblClick: (event: MouseEvent) => void;
    onFramePointerDown: (event: PointerEvent) => void;
    onFramePointerMove: (event: PointerEvent) => void;
    onFramePointerUp: (event: PointerEvent) => void;
};

export function buildParts(callbacks: BuildCallbacks): Parts {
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
        callbacks.onPrev();
    });
    next.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onNext();
    });

    // 点遮罩关闭；点图片时延迟区分单击关闭与双击放大，放大态下单击不关闭
    overlay.addEventListener('click', callbacks.onOverlayClick);
    frame.addEventListener('click', callbacks.onFrameClick);
    frame.addEventListener('dblclick', callbacks.onFrameDblClick);
    frame.addEventListener('pointerdown', callbacks.onFramePointerDown);
    frame.addEventListener('pointermove', callbacks.onFramePointerMove);
    frame.addEventListener('pointerup', callbacks.onFramePointerUp);
    frame.addEventListener('pointercancel', callbacks.onFramePointerUp);

    return { root, overlay, stage, frame, img, thumb, spinner, prev, next, count, meta };
}

export function applyOpenAnimation(
    parts: Parts,
    source: HTMLImageElement,
    box: BoxRect,
    sourceRect: SourceRect,
    sourceRadius: number,
    isStillOpen: () => boolean,
    onFinishTimer: (id: number) => void
): void {
    const reduced = safePrefersReducedMotion();
    if (!reduced && isRectVisibleInViewport(sourceRect, window.innerWidth, window.innerHeight)) {
        const flip = computeFlipTransform(sourceRect, box, sourceRadius);
        parts.frame.style.transition = 'none';
        parts.frame.style.transform = flip.transform;
        parts.frame.style.clipPath = flip.clipPath;
        parts.frame.style.opacity = '1';
        void parts.frame.offsetWidth;

        requestAnimationFrame(() => {
            if (!isStillOpen()) return;
            parts.root.classList.add('is-open');
            parts.frame.style.transition = `transform ${OPEN_DURATION_MS}ms ${EASE_SHEET}, clip-path ${OPEN_DURATION_MS}ms ${EASE_SHEET}`;
            parts.frame.style.transform = 'translate3d(0, 0, 0) scale(1)';
            parts.frame.style.clipPath = `inset(0px round ${FRAME_RADIUS_PX}px)`;

            const timer = window.setTimeout(() => {
                if (!isStillOpen()) return;
                parts.frame.style.transition = '';
                parts.frame.style.transform = '';
                parts.frame.style.clipPath = '';
            }, OPEN_DURATION_MS + 20);
            onFinishTimer(timer);
        });
    } else {
        parts.frame.style.transition = 'none';
        parts.frame.style.transform = reduced ? 'none' : 'scale(0.95)';
        parts.frame.style.clipPath = '';
        parts.frame.style.opacity = reduced ? '1' : '0';
        void parts.frame.offsetWidth;

        requestAnimationFrame(() => {
            if (!isStillOpen()) return;
            parts.root.classList.add('is-open');
            parts.frame.style.transition = reduced ? 'none' : `transform 200ms ${EASE_OUT}, opacity 180ms ease`;
            parts.frame.style.transform = 'scale(1)';
            parts.frame.style.opacity = '1';
        });
    }
}
