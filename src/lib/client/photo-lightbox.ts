/**
 * Afilmory 级沉浸照片灯箱（与全站文章 lightbox.ts 完全独立）。
 *
 * - 主舞台：滚轮/双指缩放 1x–5x、放大后拖拽、双击 1x/2.5x、键盘操作；
 * - 顶部工具栏：缩放比例、1:1 原尺寸、新标签打开原图、EXIF 侧栏、关闭；
 * - 右侧 EXIF 侧栏：标题/描述/日期/城市、相机镜头徽章、四宫格曝光参数、尺寸/比例/相册；
 * - 底部 Filmstrip：缩略图横滑，当前项高亮居中，点击瞬切。
 *
 * 页面切走时由 astro:before-swap 调 resetPhotoLightbox() 清理。
 */
import type { PhotoItem } from '../../api/stores/photos';

type Parts = {
    root: HTMLDivElement;
    img: HTMLImageElement;
    frame: HTMLDivElement;
    stage: HTMLDivElement;
    side: HTMLElement;
    sideTitle: HTMLElement;
    sideDesc: HTMLElement;
    sideDate: HTMLElement;
    sideCamera: HTMLElement;
    sideLens: HTMLElement;
    sideGrid: HTMLElement;
    sideMeta: HTMLElement;
    count: HTMLElement;
    zoomLabel: HTMLElement;
    film: HTMLElement;
    openLink: HTMLAnchorElement;
};

let parts: Parts | null = null;
let photos: PhotoItem[] = [];
let index = 0;
let isOpen = false;
let scale = 1;
let tx = 0;
let ty = 0;
let naturalScale = 1;
let lastFocus: HTMLElement | null = null;
let loadToken = 0;
let activeKeydown: ((event: KeyboardEvent) => void) | null = null;

const MIN_SCALE = 1;
const MAX_SCALE = 5;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
}

function aspectLabel(photo: PhotoItem): string {
    const ratio = (Number(photo.width) || 0) / (Number(photo.height) || 1);
    if (ratio > 1.7) return '16:9';
    if (ratio > 1.45) return '3:2';
    if (ratio > 1.2) return '4:3';
    if (ratio > 1.05) return '1:1';
    if (ratio > 0.85) return '4:5';
    if (ratio > 0.68) return '3:4';
    return '2:3';
}

function dateLong(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(photo.dateTaken || '');
    if (!match) return '拍摄时间未记录';
    const time = match[4] && match[5] ? ` · ${match[4]}:${match[5]}` : '';
    return `${match[1]}.${match[2]}.${match[3]}${time}`;
}

function cameraOf(photo: PhotoItem): string {
    return [photo.exif?.make, photo.exif?.model].filter(Boolean).join(' ') || '未知相机';
}

function focalOf(photo: PhotoItem): string {
    return String(photo.exif?.focalLength || '');
}

function exposureRows(photo: PhotoItem): Array<[string, string]> {
    const exif = photo.exif || {};
    return [
        ['焦距', exif.focalLength ? String(exif.focalLength) : '—'],
        ['光圈', exif.fNumber ? `f/${exif.fNumber}` : '—'],
        ['快门', exif.exposureTime ? String(exif.exposureTime) : '—'],
        ['ISO', exif.iso ? String(exif.iso) : '—']
    ];
}

function build(): Parts {
    document.querySelectorAll('.plb').forEach((node) => node.remove());

    const root = el('div', 'plb');
    root.hidden = true;
    root.tabIndex = -1;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '照片查看');

    const backdrop = el('div', 'plb-backdrop');
    const top = el('header', 'plb-top');
    const count = el('span', 'plb-count');
    const tools = el('div', 'plb-tools');

    const zoomOut = el('button', 'plb-btn');
    zoomOut.type = 'button';
    zoomOut.textContent = '−';
    zoomOut.setAttribute('aria-label', '缩小');
    const zoomLabel = el('span', 'plb-zoom');
    zoomLabel.textContent = '100%';
    const zoomIn = el('button', 'plb-btn');
    zoomIn.type = 'button';
    zoomIn.textContent = '+';
    zoomIn.setAttribute('aria-label', '放大');
    const one = el('button', 'plb-btn is-text');
    one.type = 'button';
    one.textContent = '1:1';
    const openLink = el('a', 'plb-btn is-text');
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = '原图';
    const sideBtn = el('button', 'plb-btn is-text');
    sideBtn.type = 'button';
    sideBtn.textContent = 'EXIF';
    const closeBtn = el('button', 'plb-btn is-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '×';
    tools.append(zoomOut, zoomLabel, zoomIn, one, openLink, sideBtn, closeBtn);
    top.append(count, tools);

    const body = el('div', 'plb-body');
    const stage = el('div', 'plb-stage');
    const frame = el('div', 'plb-frame');
    const img = el('img', 'plb-img');
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    frame.append(img);
    stage.append(frame);

    const side = el('aside', 'plb-side');
    const sideTitle = el('h2', 'plb-title');
    const sideDesc = el('p', 'plb-desc');
    const sideDate = el('p', 'plb-date');
    const cameraWrap = el('div', 'plb-badges');
    const sideCamera = el('span', 'plb-badge');
    const sideLens = el('span', 'plb-badge is-muted');
    cameraWrap.append(sideCamera, sideLens);
    const sideGrid = el('div', 'plb-grid');
    const sideMeta = el('div', 'plb-meta');
    const sideFoot = el('div', 'plb-side-foot');
    sideFoot.append(sideDate);
    side.append(sideTitle, sideDesc, cameraWrap, sideGrid, sideMeta, sideFoot);
    body.append(stage, side);

    const film = el('footer', 'plb-film');
    const filmTrack = el('div', 'plb-film-track');
    film.append(filmTrack);

    root.append(backdrop, top, body, film);
    document.body.appendChild(root);

    const setZoom = (next: number, anchorX?: number, anchorY?: number) => {
        const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, next));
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
        applyTransform();
    };

    const applyTransform = () => {
        frame.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
        zoomLabel.textContent = `${Math.round(scale * 100)}%`;
        root.classList.toggle('is-zoomed', scale > 1.01);
    };

    const resetTransform = (animate = false) => {
        if (!parts) return;
        scale = 1;
        tx = 0;
        ty = 0;
        frame.style.transition = animate ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
        applyTransform();
        if (animate) {
            window.setTimeout(() => {
                if (parts) parts.frame.style.transition = '';
            }, 240);
        }
    };

    const close = () => {
        if (!parts || !isOpen) return;
        isOpen = false;
        loadToken += 1;
        parts.root.classList.remove('is-open');
        document.documentElement.classList.remove('plb-open');
        window.setTimeout(() => {
            if (!parts) return;
            parts.root.hidden = true;
            parts.img.removeAttribute('src');
            resetTransform(false);
        }, 180);
        lastFocus?.focus?.({ preventScroll: true });
        lastFocus = null;
    };

    const setPhoto = (nextIndex: number) => {
        if (!parts || photos.length === 0) return;
        index = Math.max(0, Math.min(photos.length - 1, nextIndex));
        const photo = photos[index];
        const token = ++loadToken;
        resetTransform(false);
        parts.count.textContent = `${index + 1} / ${photos.length}`;
        parts.sideTitle.textContent = photo.title || '未命名';
        parts.sideDesc.textContent = photo.caption || '';
        parts.sideDate.textContent = [dateLong(photo), photo.city].filter(Boolean).join(' · ');
        parts.sideCamera.textContent = cameraOf(photo);
        parts.sideLens.textContent = photo.exif?.lens || '镜头未记录';
        parts.sideGrid.replaceChildren();
        for (const [label, value] of exposureRows(photo)) {
            const cell = el('div', 'plb-cell');
            const name = el('span', 'plb-cell-label');
            name.textContent = label;
            const val = el('strong', 'plb-cell-value');
            val.textContent = value;
            cell.append(name, val);
            parts.sideGrid.append(cell);
        }
        parts.sideMeta.replaceChildren();
        const dims = el('span', 'plb-meta-item');
        dims.textContent = `${photo.width || 0} × ${photo.height || 0} · ${aspectLabel(photo)}`;
        const album = el('a', 'plb-meta-item');
        album.textContent = photo.albumSlugs[0] ? `相册 · ${photo.albumSlugs[0]}` : '未归类';
        if (photo.albumSlugs[0]) album.href = `/photos/${photo.albumSlugs[0]}/`;
        parts.sideMeta.append(dims, album);
        parts.openLink.href = photo.originalUrl;
        parts.img.alt = photo.title || '相册照片';
        parts.img.classList.remove('is-loaded');
        parts.img.src = photo.thumbUrl || photo.originalUrl;

        for (const thumb of parts.film.querySelectorAll<HTMLElement>('[data-film-index]')) {
            const active = Number(thumb.dataset.filmIndex) === index;
            thumb.classList.toggle('is-active', active);
            if (active) thumb.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
        }

        const pre = new Image();
        pre.decoding = 'async';
        pre.onload = () => {
            if (!parts || token !== loadToken || !isOpen) return;
            parts.img.src = photo.originalUrl;
            parts.img.classList.add('is-loaded');
            naturalScale = Math.max(1, (pre.naturalWidth || 1) / Math.max(parts.frame.clientWidth, 1));
        };
        pre.onerror = () => {
            if (!parts || token !== loadToken) return;
            parts.img.classList.add('is-loaded');
        };
        pre.src = photo.originalUrl;
    };

    zoomOut.addEventListener('click', () => setZoom(scale - 0.5));
    zoomIn.addEventListener('click', () => setZoom(scale + 0.5));
    one.addEventListener('click', () => setZoom(naturalScale));
    sideBtn.addEventListener('click', () => {
        parts?.root.classList.toggle('is-side-hidden');
        sideBtn.classList.toggle('is-on');
    });
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', close);

    // 滚轮缩放：以光标为锚点
    stage.addEventListener(
        'wheel',
        (event) => {
            event.preventDefault();
            setZoom(scale * Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
        },
        { passive: false }
    );

    // 双击 1x <-> 2.5x
    stage.addEventListener('dblclick', (event) => {
        event.preventDefault();
        if (scale > 1.01) resetTransform(true);
        else setZoom(2.5, event.clientX, event.clientY);
    });

    // 拖拽平移（放大后）；单指/鼠标共用 Pointer Events
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let moved = 0;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDistance = 0;
    let pinchMidX = 0;
    let pinchMidY = 0;

    stage.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
            pinchMidX = (a.x + b.x) / 2;
            pinchMidY = (a.y + b.y) / 2;
            dragging = false;
            return;
        }
        dragging = true;
        startX = event.clientX;
        startY = event.clientY;
        lastX = event.clientX;
        lastY = event.clientY;
        moved = 0;
        stage.setPointerCapture?.(event.pointerId);
        stage.classList.add('is-dragging');
    });

    stage.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;
            if (pinchDistance > 0) setZoom(scale * (distance / pinchDistance), midX, midY);
            tx += midX - pinchMidX;
            ty += midY - pinchMidY;
            applyTransform();
            pinchDistance = distance;
            pinchMidX = midX;
            pinchMidY = midY;
            moved = 10;
            return;
        }
        if (!dragging) return;
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        moved += Math.hypot(dx, dy);
        if (scale > 1.01) {
            tx += dx;
            ty += dy;
            applyTransform();
        }
    });

    stage.addEventListener('pointerup', (event) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinchDistance = 0;
        dragging = false;
        stage.classList.remove('is-dragging');
        if (pointers.size === 0 && moved < 6 && scale <= 1.01) {
            // 点图片本身不关闭；点遮罩关闭。这里留空，避免误触。
        }
    });
    stage.addEventListener('pointercancel', () => {
        pointers.clear();
        dragging = false;
        pinchDistance = 0;
        stage.classList.remove('is-dragging');
    });

    const onKeydown = (event: KeyboardEvent) => {
        if (!isOpen) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
        } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setPhoto(index - 1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setPhoto(index + 1);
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

    const result: Parts = {
        root,
        img,
        frame,
        stage,
        side,
        sideTitle,
        sideDesc,
        sideDate,
        sideCamera,
        sideLens,
        sideGrid,
        sideMeta,
        count,
        zoomLabel,
        film,
        openLink
    };
    // 暴露内部方法给模块函数使用
    (result as Parts & { _setPhoto?: (i: number) => void; _setZoom?: (s: number) => void; _close?: () => void })._setPhoto = setPhoto;
    (result as Parts & { _setPhoto?: (i: number) => void; _setZoom?: (s: number) => void; _close?: () => void })._setZoom = (s: number) => setZoom(s);
    (result as Parts & { _setPhoto?: (i: number) => void; _setZoom?: (s: number) => void; _close?: () => void })._close = close;
    return result;
}

function renderFilm(): void {
    if (!parts) return;
    const track = parts.film.querySelector<HTMLElement>('.plb-film-track');
    if (!track) return;
    track.replaceChildren();
    photos.forEach((photo, i) => {
        const thumb = el('button', 'plb-thumb');
        thumb.type = 'button';
        thumb.dataset.filmIndex = String(i);
        const tiny = el('img');
        tiny.src = photo.thumbUrl;
        tiny.alt = photo.title || '';
        tiny.loading = 'lazy';
        thumb.append(tiny);
        thumb.addEventListener('click', () => {
            const internal = parts as (Parts & { _setPhoto?: (i: number) => void }) | null;
            internal?._setPhoto?.(i);
        });
        track.append(thumb);
    });
}

export function openPhotoLightbox(list: PhotoItem[], startIndex = 0): void {
    if (parts && !parts.root.isConnected) resetPhotoLightbox();
    photos = list;
    if (!parts) parts = build();
    const internal = parts as Parts & {
        _setPhoto?: (i: number) => void;
        _setZoom?: (s: number) => void;
    };
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    isOpen = true;
    parts.root.hidden = false;
    parts.root.classList.toggle('is-side-hidden', window.innerWidth < 960);
    document.documentElement.classList.add('plb-open');
    renderFilm();
    requestAnimationFrame(() => parts?.root.classList.add('is-open'));
    parts.root.focus({ preventScroll: true });
    internal._setPhoto?.(startIndex);
    internal._setZoom?.(1);
    document.addEventListener('astro:before-swap', resetPhotoLightbox, { once: true });
}

export function resetPhotoLightbox(): void {
    loadToken += 1;
    if (activeKeydown) {
        window.removeEventListener('keydown', activeKeydown);
        activeKeydown = null;
    }
    isOpen = false;
    photos = [];
    index = 0;
    scale = 1;
    tx = 0;
    ty = 0;
    document.documentElement.classList.remove('plb-open');
    document.querySelectorAll('.plb').forEach((node) => node.remove());
    parts = null;
    lastFocus = null;
}

export function closePhotoLightbox(): void {
    if (!parts) return;
    const internal = parts as Parts & { _close?: () => void };
    internal._close?.();
}
