/**
 * 相册浏览器：Afilmory 风格三视图（masonry / list / canvas）+ 弹出式筛选。
 *
 * - 首屏瀑布流由 Astro 服务端输出，客户端只做筛选/排序/视图切换；
 * - canvas 使用确定性螺旋网格 + 视口裁剪 + ThumbHash/缩略图/原图三级 LOD；
 * - 点击任意照片打开独立 photo-lightbox.ts，不再使用文章灯箱。
 */
import { thumbHashToDataURL } from 'thumbhash';
import { onPageLoad } from './mount';
import { openPhotoLightbox, resetPhotoLightbox } from './photo-lightbox';
import type { PhotoItem } from '../../api/stores/photos';

type View = 'masonry' | 'list' | 'canvas';
type SortOrder = 'newest' | 'oldest';
type Filters = {
    search: string;
    album: string;
    year: string;
    camera: string;
    lens: string;
    focal: string;
};

const FOCAL_BUCKET = (photo: PhotoItem): string => {
    const match = /(\d+(?:\.\d+)?)/.exec(String(photo.exif?.focalLength || ''));
    if (!match) return '';
    const mm = Number(match[1]);
    if (!Number.isFinite(mm)) return '';
    if (mm < 24) return '<24mm';
    if (mm < 35) return '24–35mm';
    if (mm < 70) return '35–70mm';
    if (mm < 135) return '70–135mm';
    return '≥135mm';
};

function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
}

function lensOf(photo: PhotoItem): string {
    return String(photo.exif?.lens || '');
}

function yearOf(photo: PhotoItem): string {
    return (/^(\d{4})/.exec(photo.dateTaken || '') || [])[1] || '';
}

function dateLabel(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[1]}.${match[2]}.${match[3]}` : '时间未记录';
}

function exifLine(photo: PhotoItem): string {
    const exif = photo.exif || {};
    return [
        exif.focalLength ? String(exif.focalLength) : '',
        exif.fNumber ? `f/${exif.fNumber}` : '',
        exif.exposureTime ? String(exif.exposureTime) : '',
        exif.iso ? `ISO ${exif.iso}` : ''
    ]
        .filter(Boolean)
        .join(' · ');
}

function decodeThumbHash(hash: string): string {
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return thumbHashToDataURL(bytes);
    } catch {
        return '';
    }
}

function matches(photo: PhotoItem, filters: Filters): boolean {
    const search = filters.search.trim().toLowerCase();
    if (search) {
        const haystack = [
            photo.title || '',
            photo.caption || '',
            photo.city || '',
            cameraOf(photo),
            lensOf(photo),
            ...(photo.albumSlugs || [])
        ]
            .join(' ')
            .toLowerCase();
        if (!haystack.includes(search)) return false;
    }
    if (filters.album && !(photo.albumSlugs || []).includes(filters.album)) return false;
    if (filters.year && yearOf(photo) !== filters.year) return false;
    if (filters.camera && cameraOf(photo) !== filters.camera) return false;
    if (filters.lens && lensOf(photo) !== filters.lens) return false;
    if (filters.focal && FOCAL_BUCKET(photo) !== filters.focal) return false;
    return true;
}

function sortPhotos(list: PhotoItem[], order: SortOrder): PhotoItem[] {
    return [...list].sort((a, b) => {
        const at = Date.parse(a.dateTaken || '') || 0;
        const bt = Date.parse(b.dateTaken || '') || 0;
        return order === 'oldest' ? at - bt : bt - at;
    });
}

type CanvasController = {
    activate: () => void;
    deactivate: () => void;
    setPhotos: (list: PhotoItem[]) => void;
    destroy: () => void;
};

function createCanvasController(
    canvas: HTMLElement,
    onOpen: (photoId: string) => void
): CanvasController {
    const world = canvas.querySelector<HTMLElement>('[data-canvas-world]');
    const zoomLabel = canvas.querySelector<HTMLElement>('[data-canvas-zoom]');
    const minimap = canvas.querySelector<HTMLCanvasElement>('[data-canvas-minimap]');
    const caption = canvas.querySelector<HTMLElement>('[data-canvas-caption]');
    if (!world) throw new Error('canvas world missing');
    // 固定定位元素放进 body，避免被博客布局的包含块限制在 .book-page 内。
    document.body.appendChild(canvas);
    canvas.hidden = true;

    const CELL = 250;
    const MAX_W = 238;
    const MAX_H = 238;
    let list: PhotoItem[] = [];
    let items: Array<{
        photo: PhotoItem;
        x: number;
        y: number;
        w: number;
        h: number;
        node: HTMLButtonElement | null;
        hdTimer: number;
    }> = [];
    let tx = 0;
    let ty = 0;
    let scale = 1;
    let active = false;
    let initialized = false;
    let raf = 0;
    let inertia = 0;
    let lastFrame = 0;
    let vx = 0;
    let vy = 0;
    let dragging = false;
    let moved = 0;
    let lastX = 0;
    let lastY = 0;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDistance = 0;
    let pinchMidX = 0;
    let pinchMidY = 0;

    const cellOrder = (count: number): Array<[number, number]> => {
        const cells: Array<[number, number]> = [[0, 0]];
        let ring = 1;
        while (cells.length < count) {
            for (let x = -ring; x <= ring; x += 1) {
                cells.push([x, -ring], [x, ring]);
            }
            for (let y = -ring + 1; y <= ring - 1; y += 1) {
                cells.push([-ring, y], [ring, y]);
            }
            ring += 1;
        }
        return cells.slice(0, count);
    };

    const hashSeed = (id: string): number => {
        let h = 2166136261;
        for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
        return h >>> 0;
    };

    const layout = () => {
        const cells = cellOrder(list.length);
        items = list.map((photo, i) => {
            const [cx, cy] = cells[i];
            const aspect = (Number(photo.width) || 1.5) / (Number(photo.height) || 1);
            let w = Math.sqrt(MAX_W * MAX_H * aspect);
            w = Math.min(MAX_W, Math.max(120, w));
            let h = w / aspect;
            if (h > MAX_H) {
                h = MAX_H;
                w = h * aspect;
            }
            const seed = hashSeed(photo.id);
            const jitterX = ((seed % 17) - 8) * 0.8;
            const jitterY = (((seed >> 5) % 17) - 8) * 0.8;
            return {
                photo,
                x: cx * CELL + jitterX,
                y: cy * CELL + jitterY,
                w,
                h,
                node: null,
                hdTimer: 0
            };
        });
        world.replaceChildren();
        if (items.length === 0) return;
        if (!initialized) {
            const rect = canvas.getBoundingClientRect();
            tx = rect.width / 2;
            ty = rect.height / 2;
            initialized = true;
        }
        applyTransform();
    };

    const minimapProjection = () => {
        if (!minimap || items.length === 0) return null;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const item of items) {
            minX = Math.min(minX, item.x - item.w / 2);
            maxX = Math.max(maxX, item.x + item.w / 2);
            minY = Math.min(minY, item.y - item.h / 2);
            maxY = Math.max(maxY, item.y + item.h / 2);
        }
        const pad = 40;
        minX -= pad;
        minY -= pad;
        maxX += pad;
        maxY += pad;
        const s = Math.min((minimap.width - 12) / Math.max(1, maxX - minX), (minimap.height - 12) / Math.max(1, maxY - minY));
        return {
            s,
            ox: minimap.width / 2 - ((minX + maxX) / 2) * s,
            oy: minimap.height / 2 - ((minY + maxY) / 2) * s
        };
    };

    const drawMinimap = () => {
        if (!minimap) return;
        const ctx = minimap.getContext('2d');
        const projection = minimapProjection();
        if (!ctx) return;
        ctx.clearRect(0, 0, minimap.width, minimap.height);
        if (!projection) return;
        const styles = getComputedStyle(document.documentElement);
        ctx.fillStyle = styles.getPropertyValue('--text-muted').trim() || '#7b8490';
        ctx.globalAlpha = 0.32;
        for (const item of items) {
            ctx.fillRect(
                (item.x - item.w / 2) * projection.s + projection.ox,
                (item.y - item.h / 2) * projection.s + projection.oy,
                Math.max(2, item.w * projection.s),
                Math.max(2, item.h * projection.s)
            );
        }
        ctx.globalAlpha = 1;
        const rect = canvas.getBoundingClientRect();
        ctx.strokeStyle = styles.getPropertyValue('--color-link').trim() || '#4a8cff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(
            (-tx / scale) * projection.s + projection.ox,
            (-ty / scale) * projection.s + projection.oy,
            (rect.width / scale) * projection.s,
            (rect.height / scale) * projection.s
        );
    };

    const applyTransform = () => {
        world.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
        if (zoomLabel) zoomLabel.textContent = `${Math.round(scale * 100)}%`;
        updateVisible();
        drawMinimap();
    };

    const createNode = (item: (typeof items)[number]): HTMLButtonElement => {
        const node = document.createElement('button');
        node.type = 'button';
        node.className = 'canvas-item';
        node.dataset.photoId = item.photo.id;
        node.style.left = `${(item.x - item.w / 2).toFixed(1)}px`;
        node.style.top = `${(item.y - item.h / 2).toFixed(1)}px`;
        node.style.width = `${item.w.toFixed(1)}px`;
        node.style.height = `${item.h.toFixed(1)}px`;
        node.style.setProperty('--ar', String(item.w / Math.max(item.h, 1)));
        const hash = item.photo.thumbHash ? decodeThumbHash(item.photo.thumbHash) : '';
        const ph = document.createElement(hash ? 'img' : 'span');
        ph.className = 'canvas-ph';
        if (hash && ph instanceof HTMLImageElement) ph.src = hash;
        const img = document.createElement('img');
        img.className = 'canvas-img';
        img.alt = item.photo.title || '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.dataset.src = item.photo.thumbUrl;
        img.dataset.original = item.photo.originalUrl;
        const cardCap = document.createElement('span');
        cardCap.className = 'canvas-cap';
        cardCap.textContent = item.photo.title || '';
        node.append(ph, img, cardCap);
        node.addEventListener('click', (event) => {
            event.stopPropagation();
            if (moved < 6) onOpen(item.photo.id);
        });
        node.addEventListener('pointerenter', () => {
            if (!caption) return;
            caption.hidden = false;
            caption.textContent = [dateLabel(item.photo), cameraOf(item.photo)].filter(Boolean).join(' · ');
        });
        node.addEventListener('pointerleave', () => {
            if (caption) caption.hidden = true;
        });
        return node;
    };

    const updateLOD = (visible: Array<(typeof items)[number]>) => {
        for (const item of visible) {
            if (!item.node) continue;
            const img = item.node.querySelector<HTMLImageElement>('.canvas-img');
            if (!img) continue;
            if (scale < 0.28) {
                img.style.opacity = '0';
                img.removeAttribute('src');
                window.clearTimeout(item.hdTimer);
                continue;
            }
            if (scale >= 1.35) {
                if (!item.hdTimer && img.dataset.original && img.getAttribute('src') !== img.dataset.original) {
                    item.hdTimer = window.setTimeout(() => {
                        if (!active || !item.node) return;
                        img.src = img.dataset.original || '';
                        img.style.opacity = '1';
                    }, 250);
                }
            } else {
                window.clearTimeout(item.hdTimer);
                item.hdTimer = 0;
                if (img.dataset.src && img.getAttribute('src') !== img.dataset.src) {
                    img.src = img.dataset.src;
                    img.style.opacity = '1';
                }
            }
        }
    };

    const updateVisible = () => {
        const rect = canvas.getBoundingClientRect();
        const margin = CELL * 1.6;
        const xMin = (-tx - margin) / scale;
        const xMax = (rect.width - tx + margin) / scale;
        const yMin = (-ty - margin) / scale;
        const yMax = (rect.height - ty + margin) / scale;
        const visible: Array<(typeof items)[number]> = [];
        for (const item of items) {
            const intersects =
                item.x + item.w / 2 > xMin &&
                item.x - item.w / 2 < xMax &&
                item.y + item.h / 2 > yMin &&
                item.y - item.h / 2 < yMax;
            if (intersects) {
                if (!item.node && visible.length < 60) {
                    item.node = createNode(item);
                    world.appendChild(item.node);
                }
                if (item.node) visible.push(item);
            } else if (item.node) {
                window.clearTimeout(item.hdTimer);
                item.hdTimer = 0;
                item.node.remove();
                item.node = null;
            }
        }
        updateLOD(visible);
    };

    const clampScale = (value: number) => Math.max(0.15, Math.min(3, value));

    const zoomAt = (clientX: number, clientY: number, factor: number) => {
        const rect = canvas.getBoundingClientRect();
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        const worldX = (mx - tx) / scale;
        const worldY = (my - ty) / scale;
        scale = clampScale(scale * factor);
        tx = mx - worldX * scale;
        ty = my - worldY * scale;
        applyTransform();
    };

    const reset = () => {
        const rect = canvas.getBoundingClientRect();
        tx = rect.width / 2;
        ty = rect.height / 2;
        scale = 1;
        applyTransform();
    };

    const stopInertia = () => {
        inertia = 0;
        cancelAnimationFrame(raf);
        raf = 0;
    };

    const startInertia = () => {
        stopInertia();
        if (Math.abs(vx) < 0.02 && Math.abs(vy) < 0.02) return;
        lastFrame = performance.now();
        const step = (now: number) => {
            const dt = Math.min(34, now - lastFrame) / 16.67;
            lastFrame = now;
            tx += vx * dt;
            ty += vy * dt;
            vx *= 0.92;
            vy *= 0.92;
            applyTransform();
            if (Math.abs(vx) > 0.02 || Math.abs(vy) > 0.02) raf = requestAnimationFrame(step);
            else raf = 0;
        };
        raf = requestAnimationFrame(step);
    };

    const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        const target = event.target as Element | null;
        if (target?.closest(".canvas-topbar, .canvas-hud")) return;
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
        moved = 0;
        lastX = event.clientX;
        lastY = event.clientY;
        vx = 0;
        vy = 0;
        stopInertia();
    };

    const onPointerMove = (event: PointerEvent) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;
            if (pinchDistance > 0) zoomAt(midX, midY, distance / pinchDistance);
            tx += midX - pinchMidX;
            ty += midY - pinchMidY;
            pinchDistance = distance;
            pinchMidX = midX;
            pinchMidY = midY;
            applyTransform();
            return;
        }
        if (!dragging) return;
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        moved += Math.hypot(dx, dy);
        tx += dx;
        ty += dy;
        vx = dx;
        vy = dy;
        applyTransform();
    };

    const onPointerUp = (event: PointerEvent) => {
        pointers.delete(event.pointerId);
        if (pointers.size < 2) pinchDistance = 0;
        if (pointers.size === 0) {
            dragging = false;
            if (moved > 6) startInertia();
        }
    };

    const onWheel = (event: WheelEvent) => {
        event.preventDefault();
        zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0015));
    };

    const onKeydown = (event: KeyboardEvent) => {
        if (!active) return;
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            tx += 80;
            applyTransform();
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            tx -= 80;
            applyTransform();
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            ty += 80;
            applyTransform();
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            ty -= 80;
            applyTransform();
        } else if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            const rect = canvas.getBoundingClientRect();
            zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1.2);
        } else if (event.key === '-') {
            event.preventDefault();
            const rect = canvas.getBoundingClientRect();
            zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1 / 1.2);
        } else if (event.key === '0') {
            event.preventDefault();
            reset();
        }
    };

    const onResize = () => {
        if (!active) return;
        if (!initialized) reset();
        else applyTransform();
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', onResize, { passive: true });

    const navigateMinimap = (event: PointerEvent) => {
        if (!minimap) return;
        const projection = minimapProjection();
        if (!projection) return;
        const box = minimap.getBoundingClientRect();
        const mx = (event.clientX - box.left) * (minimap.width / Math.max(1, box.width));
        const my = (event.clientY - box.top) * (minimap.height / Math.max(1, box.height));
        const worldX = (mx - projection.ox) / projection.s;
        const worldY = (my - projection.oy) / projection.s;
        const rect = canvas.getBoundingClientRect();
        tx = rect.width / 2 - worldX * scale;
        ty = rect.height / 2 - worldY * scale;
        applyTransform();
    };
    const onMinimapPointerDown = (event: PointerEvent) => {
        event.stopPropagation();
        minimap?.setPointerCapture?.(event.pointerId);
        navigateMinimap(event);
    };
    const onMinimapPointerMove = (event: PointerEvent) => {
        if (event.buttons > 0) navigateMinimap(event);
    };
    if (minimap) {
        minimap.addEventListener('pointerdown', onMinimapPointerDown);
        minimap.addEventListener('pointermove', onMinimapPointerMove);
    }

    canvas.querySelector('[data-canvas-zoom-in]')?.addEventListener('click', () => {
        const rect = canvas.getBoundingClientRect();
        zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1.25);
    });
    canvas.querySelector('[data-canvas-zoom-out]')?.addEventListener('click', () => {
        const rect = canvas.getBoundingClientRect();
        zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1 / 1.25);
    });
    canvas.querySelector('[data-canvas-reset]')?.addEventListener('click', reset);

    return {
        activate: () => {
            active = true;
            canvas.hidden = false;
            initialized = false;
            layout();
            reset();
            applyTransform();
        },
        deactivate: () => {
            active = false;
            canvas.hidden = true;
            stopInertia();
            pointers.clear();
            dragging = false;
            pinchDistance = 0;
        },
        setPhotos: (next) => {
            list = next;
            layout();
            if (active) applyTransform();
        },
        destroy: () => {
            active = false;
            stopInertia();
            window.removeEventListener('keydown', onKeydown);
            window.removeEventListener('resize', onResize);
            canvas.removeEventListener('pointerdown', onPointerDown);
            canvas.removeEventListener('pointermove', onPointerMove);
            canvas.removeEventListener('pointerup', onPointerUp);
            canvas.removeEventListener('pointercancel', onPointerUp);
            canvas.removeEventListener('wheel', onWheel);
            if (minimap) {
                minimap.removeEventListener('pointerdown', onMinimapPointerDown);
                minimap.removeEventListener('pointermove', onMinimapPointerMove);
            }
            for (const item of items) {
                window.clearTimeout(item.hdTimer);
                item.hdTimer = 0;
            }
            world.replaceChildren();
            canvas.remove();
        }
    };
}

function initRoot(root: HTMLElement): (() => void) | void {
    const dataNode = root.querySelector<HTMLScriptElement>('[data-photo-data]');
    if (!dataNode?.textContent) return;
    let all: PhotoItem[] = [];
    try {
        all = JSON.parse(dataNode.textContent) as PhotoItem[];
    } catch {
        return;
    }
    if (!Array.isArray(all) || all.length === 0) return;

    const grid = root.querySelector<HTMLElement>('[data-photo-grid]');
    const listPanel = root.querySelector<HTMLElement>('[data-view-panel="list"]');
    const canvasPanel = root.querySelector<HTMLElement>('[data-view-panel="canvas"]');
    const canvas = root.querySelector<HTMLElement>('[data-canvas]');
    const countNode = root.querySelector<HTMLElement>('[data-photo-count]');
    const emptyNode = root.querySelector<HTMLElement>('[data-empty]');
    const filterPanel = root.querySelector<HTMLElement>('[data-filter-panel]');
    const filterToggle = root.querySelector<HTMLButtonElement>('[data-filter-toggle]');
    const filterBadge = root.querySelector<HTMLElement>('[data-filter-badge]');
    const viewButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-view-btn]'));
    const albumTabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-album-tab]'));
    const searchInput = root.querySelector<HTMLInputElement>('[data-filter-search]');
    const albumSelect = root.querySelector<HTMLSelectElement>('[data-filter-album]');
    const yearSelect = root.querySelector<HTMLSelectElement>('[data-filter-year]');
    const cameraSelect = root.querySelector<HTMLSelectElement>('[data-filter-camera]');
    const lensSelect = root.querySelector<HTMLSelectElement>('[data-filter-lens]');
    const focalSelect = root.querySelector<HTMLSelectElement>('[data-filter-focal]');
    const sortSelect = root.querySelector<HTMLSelectElement>('[data-filter-sort]');
    const resetButton = root.querySelector<HTMLButtonElement>('[data-filter-reset]');
    const canvasBack = root.querySelector<HTMLButtonElement>('[data-canvas-back]');
    const cards = new Map<string, HTMLElement>();
    for (const card of Array.from(grid?.querySelectorAll<HTMLElement>('.pcard') || [])) {
        const id = card.dataset.photoId;
        if (id) cards.set(id, card);
    }

    const abort = new AbortController();
    const signal = abort.signal;
    const filters: Filters = {
        search: '',
        album: root.dataset.activeAlbum || '',
        year: '',
        camera: '',
        lens: '',
        focal: ''
    };
    let sortOrder: SortOrder = 'newest';
    let view: View = 'masonry';
    let filtered: PhotoItem[] = [];

    const canvasController = canvas ? createCanvasController(canvas, (photoId) => {
        const idx = filtered.findIndex((photo) => photo.id === photoId);
        if (idx >= 0) openPhotoLightbox(filtered, idx);
    }) : null;

    const setActiveView = (next: View) => {
        view = next;
        for (const button of viewButtons) {
            const active = button.dataset.viewBtn === next;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        for (const panel of Array.from(root.querySelectorAll<HTMLElement>('[data-view-panel]'))) {
            panel.hidden = panel.dataset.viewPanel !== next;
        }
        document.documentElement.classList.toggle('photos-canvas-open', next === 'canvas');
        if (next === 'canvas') {
            canvasController?.activate();
            canvasController?.setPhotos(filtered);
        } else {
            canvasController?.deactivate();
        }
        const url = new URL(window.location.href);
        if (next === 'masonry') url.searchParams.delete('view');
        else url.searchParams.set('view', next);
        window.history.replaceState(null, '', url);
    };

    const syncFilterBadge = () => {
        const albumActive = root.dataset.albumTabsMode === 'link' ? '' : filters.album;
        const count = [filters.search, albumActive, filters.year, filters.camera, filters.lens, filters.focal].filter(Boolean).length;
        if (filterBadge) {
            filterBadge.hidden = count === 0;
            filterBadge.textContent = String(count);
        }
    };

    const applyMasonry = (list: PhotoItem[]) => {
        if (!grid) return;
        const ids = new Set(list.map((photo) => photo.id));
        for (const [id, card] of cards) card.hidden = !ids.has(id);
        for (const photo of list) {
            const card = cards.get(photo.id);
            if (card) grid.appendChild(card);
        }
    };

    const buildList = (list: PhotoItem[]) => {
        if (!listPanel) return;
        listPanel.replaceChildren();
        list.forEach((photo, i) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'plist-row';
            row.dataset.photoId = photo.id;
            row.dataset.index = String(i);
            const thumb = document.createElement('span');
            thumb.className = 'plist-thumb';
            const ph = document.createElement('span');
            ph.className = 'plist-ph';
            const hash = photo.thumbHash ? decodeThumbHash(photo.thumbHash) : '';
            if (hash) ph.style.backgroundImage = `url("${hash}")`;
            const img = document.createElement('img');
            img.src = photo.thumbUrl;
            img.alt = '';
            img.loading = 'lazy';
            thumb.append(ph, img);
            const body = document.createElement('span');
            body.className = 'plist-body';
            const title = document.createElement('strong');
            title.className = 'plist-title';
            title.textContent = photo.title || '未命名';
            const meta = document.createElement('span');
            meta.className = 'plist-meta';
            meta.textContent = [dateLabel(photo), cameraOf(photo), lensOf(photo)].filter(Boolean).join(' · ');
            const exif = document.createElement('span');
            exif.className = 'plist-exif';
            exif.textContent = exifLine(photo);
            body.append(title, meta, exif);
            row.append(thumb, body);
            listPanel.append(row);
        });
    };

    const applyFilters = () => {
        filtered = sortPhotos(all.filter((photo) => matches(photo, filters)), sortOrder);
        if (countNode) countNode.textContent = String(filtered.length);
        if (emptyNode) emptyNode.hidden = filtered.length > 0;
        syncFilterBadge();
        applyMasonry(filtered);
        buildList(filtered);
        canvasController?.setPhotos(filtered);
    };

    const openById = (photoId: string) => {
        const idx = filtered.findIndex((photo) => photo.id === photoId);
        if (idx >= 0) openPhotoLightbox(filtered, idx);
    };

    // 瀑布流点击
    grid?.addEventListener(
        'click',
        (event) => {
            const target = event.target as Element | null;
            const card = target?.closest<HTMLElement>('.pcard');
            if (card?.dataset.photoId) openById(card.dataset.photoId);
        },
        { signal }
    );

    // 列表点击
    listPanel?.addEventListener(
        'click',
        (event) => {
            const target = event.target as Element | null;
            const row = target?.closest<HTMLElement>('.plist-row');
            if (row?.dataset.photoId) openById(row.dataset.photoId);
        },
        { signal }
    );

    // 视图切换
    viewButtons.forEach((button) => {
        button.addEventListener('click', () => {
            const next = (button.dataset.viewBtn || 'masonry') as View;
            if (next === view) return;
            setActiveView(next);
        });
    });

    // 相册 Tabs（筛选模式）
    albumTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            filters.album = tab.dataset.albumValue || '';
            for (const item of albumTabs) item.classList.toggle('is-active', item === tab);
            if (albumSelect) albumSelect.value = filters.album;
            applyFilters();
        });
    });

    // 筛选面板
    filterToggle?.addEventListener('click', () => {
        const open = filterPanel?.hidden === false;
        if (filterPanel) filterPanel.hidden = open;
        filterToggle.setAttribute('aria-expanded', open ? 'false' : 'true');
    });

    const onFilterChange = () => {
        filters.search = searchInput?.value || '';
        filters.album = albumSelect?.value || '';
        filters.year = yearSelect?.value || '';
        filters.camera = cameraSelect?.value || '';
        filters.lens = lensSelect?.value || '';
        filters.focal = focalSelect?.value || '';
        sortOrder = (sortSelect?.value || 'newest') as SortOrder;
        for (const tab of albumTabs) {
            tab.classList.toggle('is-active', (tab.dataset.albumValue || '') === filters.album);
        }
        applyFilters();
    };
    searchInput?.addEventListener('input', onFilterChange, { signal });
    for (const select of [albumSelect, yearSelect, cameraSelect, lensSelect, focalSelect, sortSelect]) {
        select?.addEventListener('change', onFilterChange, { signal });
    }
    resetButton?.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        for (const select of [albumSelect, yearSelect, cameraSelect, lensSelect, focalSelect]) if (select) select.value = '';
        if (sortSelect) sortSelect.value = 'newest';
        for (const tab of albumTabs) tab.classList.toggle('is-active', (tab.dataset.albumValue || '') === '');
        onFilterChange();
    });

    canvasBack?.addEventListener('click', () => setActiveView('masonry'));

    // 点击照片打开灯箱（瀑布流/列表）；canvas 内部自己处理
    const queryView = new URLSearchParams(window.location.search).get('view');
    if (queryView === 'list' || queryView === 'canvas') {
        setActiveView(queryView);
    } else {
        setActiveView('masonry');
    }

    // 首屏：把 ThumbHash 画成占位
    for (const ph of Array.from(grid?.querySelectorAll<HTMLImageElement>('img.pcard-ph[data-thumbhash]') || [])) {
        const hash = ph.dataset.thumbhash;
        if (!hash) continue;
        const data = decodeThumbHash(hash);
        if (data) ph.src = data;
    }
    for (const img of Array.from(grid?.querySelectorAll<HTMLImageElement>('.pcard-img') || [])) {
        if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
        else img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
    }

    applyFilters();

    // ?p=<photoId> 自动打开
    let autoTimer = 0;
    const photoId = new URLSearchParams(window.location.search).get('p');
    if (photoId) {
        autoTimer = window.setTimeout(() => openById(photoId), 160);
    }

    return () => {
        window.clearTimeout(autoTimer);
        abort.abort();
        canvasController?.destroy();
        resetPhotoLightbox();
        document.documentElement.classList.remove('photos-canvas-open');
    };
}

onPageLoad(() => {
    const root = document.querySelector<HTMLElement>('[data-photo-explorer]');
    if (!root) return;
    return initRoot(root);
});
