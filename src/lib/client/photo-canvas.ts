/**
 * 漫游画布：WebGL2 引擎（`@afilmory/photo-canvas`，MIT）负责照片块渲染，
 * DOM 只保留工具条、Dock、缩放 HUD、小地图与分组标题覆盖层。
 *
 * 引擎负责：照片纹理图集 / ThumbHash 占位 / LOD 缩略图 / 平移缩放惯性 /
 * 排列过渡 / 点击与悬停命中 / 相机取景。
 * 本文件负责：生命周期、排列与排序、分组标题（复用 labelCamera 防重叠）、
 * 小地图、缩放 HUD、键盘与滚轮习惯、灯箱/地图切换时的 pause/resume。
 */
import {
    ISLAND_LABEL_HEIGHT,
    ISLAND_SPACING,
    PhotoCanvasEngine,
    isPhotoCanvasSupported,
    worldRectToScreen,
    type Arrangement,
    type CanvasPhoto as EnginePhoto,
    type FrameState,
    type Island
} from '../vendor/photo-canvas';
import { ARRANGEMENT_LABELS, type CanvasArrangement } from '../photos/layout';
import { LABEL_BASE_FONT, LABEL_HIDE_RATIO, labelCamera } from '../photos/label-scale';
import { createTippy } from './tippy';
import type { PhotoItem } from '../../api/stores/photos';

export interface CanvasControllerOptions {
    onOpen: (photoId: string) => void;
    onExit: () => void;
    albumTitles: Record<string, string>;
    /** 分组标题第二行的排序切换：当前顺序与点击切换 */
    getSortOrder: () => 'newest' | 'oldest';
    onSortToggle: () => void;
}

export interface CanvasController {
    activate: () => void;
    /** 拉回居中鸟瞰视图（漫游里的 Esc / 「居中」按钮） */
    resetCamera: () => void;
    deactivate: () => void;
    setPhotos: (list: PhotoItem[]) => void;
    setArrangement: (next: CanvasArrangement) => void;
    getArrangement: () => CanvasArrangement;
    /** 灯箱打开时暂停渲染循环 */
    pause: () => void;
    /** 灯箱关闭、回到画布时恢复渲染 */
    resume: () => void;
    destroy: () => void;
}

type LabelEntry = {
    el: HTMLElement;
    island: Island;
};

const ENGINE_ARRANGEMENT: Record<CanvasArrangement, Arrangement> = {
    wall: 'wall',
    color: 'color',
    date: 'month',
    camera: 'camera',
    album: 'album'
};

/** 标题可用世界高度：群岛标题带 + 行间距（与 vendor scene.ts 常量对齐） */
const LABEL_ROOM = ISLAND_LABEL_HEIGHT + ISLAND_SPACING;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
}

function dateLabel(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
}

/** base64 ThumbHash → Uint8Array；解码失败时返回 null，引擎保留纯色占位。 */
function decodeThumbHash(hash?: string): Uint8Array | null {
    if (!hash) return null;
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
}

const reducedMotion = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createCanvasController(canvas: HTMLElement, options: CanvasControllerOptions): CanvasController {
    const glCanvas = canvas.querySelector<HTMLCanvasElement>('[data-canvas-gl]');
    const islandLayer = canvas.querySelector<HTMLElement>('[data-canvas-islands]');
    const zoomLabel = canvas.querySelector<HTMLElement>('[data-canvas-zoom]');
    const zoomInput = canvas.querySelector<HTMLInputElement>('[data-canvas-zoom-input]');
    const minimap = canvas.querySelector<HTMLCanvasElement>('[data-canvas-minimap]');
    const caption = canvas.querySelector<HTMLElement>('[data-canvas-caption]');
    const dock = canvas.querySelector<HTMLElement>('[data-canvas-dock]');
    const dockIndicator = canvas.querySelector<HTMLElement>('[data-dock-indicator]');
    const statusLabel = canvas.querySelector<HTMLElement>('[data-canvas-status]');
    const hud = canvas.querySelector<HTMLElement>('.canvas-hud');
    if (!glCanvas) throw new Error('[photo-canvas] WebGL canvas missing');

    // 全屏画布挂到 body：避免被 .book-page 的包含块和过渡动画限制。
    document.body.appendChild(canvas);
    canvas.hidden = true;

    const abort = new AbortController();
    const { signal } = abort;
    // 标签与降级网格会随筛选重建：每次重建用独立的 AbortController，
    // 避免长期存活的 signal 把已移除节点的监听器一直留在内存里。
    let labelAbort = new AbortController();
    let fallbackAbort = new AbortController();

    let photos: PhotoItem[] = [];
    let photoById = new Map<string, PhotoItem>();
    let arrangement: CanvasArrangement = 'wall';
    let active = false;
    let paused = false;
    let destroyed = false;
    let engine: PhotoCanvasEngine | null = null;
    let fallback = false;
    let fallbackEl: HTMLElement | null = null;
    let fallbackGrid: HTMLElement | null = null;
    let latestFrame: FrameState | null = null;
    let activateFrame = 0;
    let resizeFrame = 0;
    let labelBaseFont = LABEL_BASE_FONT;
    let labels: LabelEntry[] = [];
    let labelTips: Array<ReturnType<typeof createTippy>[number]> = [];
    let lastIslands: Island[] | null = null;
    let lastLabelStyle = '';
    let lastZoomText = '';
    let lastStatusText = '';
    let minimapProjection: { s: number; ox: number; oy: number } | null = null;

    const siteArrangement = (): CanvasArrangement => arrangement;

    /**
     * Dock 按钮联动：与旧实现相同，没有内容的排列不显示。
     * （引擎自带的 availableArrangements 还包含 tag/location，本页 UI 不暴露。）
     */
    const available = (): CanvasArrangement[] => {
        const list: CanvasArrangement[] = ['wall'];
        if (photos.length === 0) return list;
        list.push('color');
        if (photos.some((photo) => photo.dateTaken)) list.push('date');
        if (photos.some((photo) => cameraOf(photo))) list.push('camera');
        if (photos.some((photo) => (photo.albumSlugs?.[0] || '') !== '')) list.push('album');
        return list;
    };

    const refreshLabelBase = () => {
        const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        labelBaseFont = rootFont * 0.74;
    };

    const toEnginePhoto = (photo: PhotoItem): EnginePhoto => {
        const width = Number(photo.width) || 0;
        const height = Number(photo.height) || 0;
        const slug = photo.albumSlugs?.[0] || '';
        const album = slug ? options.albumTitles[slug] || slug : '';
        return {
            id: photo.id,
            aspectRatio: width > 0 && height > 0 ? width / height : 1.5,
            thumbnailUrl: photo.thumbUrl,
            thumbHash: decodeThumbHash(photo.thumbHash),
            dateTaken: photo.dateTaken || '',
            camera: cameraOf(photo) || null,
            tags: [],
            place: photo.city || null,
            album: album || null
        };
    };

    const enginePhotos = () => photos.map(toEnginePhoto);

    const destroyEngine = () => {
        const current = engine;
        engine = null;
        if (!current) return;
        try {
            current.destroy();
        } catch {
            // 上下文已经丢失时 destroy 内部可能拿不到资源，忽略即可
        }
    };

    const updateCaption = (photoId: string | null) => {
        if (!caption) return;
        if (!photoId) {
            caption.hidden = true;
            return;
        }
        const photo = photoById.get(photoId);
        if (!photo) {
            caption.hidden = true;
            return;
        }
        caption.hidden = false;
        caption.textContent = [photo.title || '', dateLabel(photo), cameraOf(photo)].filter(Boolean).join(' · ');
    };

    /* ------------------------------ 分组标题 ------------------------------ */

    const destroyLabelTips = () => {
        labelTips.forEach((tip) => tip.destroy());
        labelTips = [];
    };

    const renderLabels = (islands: Island[]) => {
        if (!islandLayer) return;
        labelAbort.abort();
        labelAbort = new AbortController();
        const labelSignal = labelAbort.signal;
        destroyLabelTips();
        islandLayer.replaceChildren();
        labels = [];
        const order = options.getSortOrder();
        for (const island of islands) {
            const label = document.createElement('div');
            label.className = 'canvas-island-label';
            label.dataset.islandKey = island.key;

            const head = document.createElement('div');
            head.className = 'canvas-island-head';

            const focus = document.createElement('button');
            focus.type = 'button';
            focus.className = 'canvas-island-focus';
            focus.setAttribute('aria-label', `聚焦「${island.label}」分组，${island.count} 张照片`);
            const name = document.createElement('span');
            name.className = 'canvas-island-name';
            // 日期分组在低缩放时只显示「YY.MM」，避免「2026 年 12 月」被截成「2026 年…」
            const month = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(island.label);
            if (month) {
                const long = document.createElement('span');
                long.className = 'canvas-island-name-long';
                long.textContent = island.label;
                const short = document.createElement('span');
                short.className = 'canvas-island-name-short';
                short.textContent = `${month[1].slice(2)}.${month[2].padStart(2, '0')}`;
                name.append(long, short);
            } else {
                name.textContent = island.label;
            }
            focus.append(name);
            focus.addEventListener(
                'click',
                (event) => {
                    event.stopPropagation();
                    engine?.flyToIsland(island.key);
                },
                { signal: labelSignal }
            );

            const sort = document.createElement('button');
            sort.type = 'button';
            sort.className = 'canvas-island-sort';
            sort.dataset.canvasSort = order;
            const sortLabel =
                order === 'newest' ? '当前最新优先，点击切换为最早优先' : '当前最早优先，点击切换为最新优先';
            sort.setAttribute('aria-label', sortLabel);
            sort.innerHTML =
                '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v15"></path><path d="M6 13l6 6 6-6"></path></svg>';
            // 不暂停 / 不冒泡，避免排序点击被当成聚焦分组或画布拖拽的起点
            sort.addEventListener('pointerdown', (event) => event.stopPropagation(), { signal: labelSignal });
            sort.addEventListener(
                'click',
                (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    options.onSortToggle();
                },
                { signal: labelSignal }
            );
            labelTips.push(
                ...createTippy(sort, {
                    content: sortLabel,
                    placement: 'top',
                    touch: false,
                    zIndex: 100001,
                    appendTo: () => document.body
                })
            );

            head.append(focus, sort);

            const sub = document.createElement('span');
            sub.className = 'canvas-island-sub';
            const count = document.createElement('span');
            count.className = 'canvas-island-count';
            count.textContent = `${island.count} 张`;
            sub.append(count);
            if (island.period) {
                const period = document.createElement('span');
                period.className = 'canvas-island-period';
                period.textContent = island.period;
                sub.append(period);
            }
            sub.addEventListener(
                'click',
                (event) => {
                    event.stopPropagation();
                    engine?.flyToIsland(island.key);
                },
                { signal: labelSignal }
            );

            label.append(head, sub);
            islandLayer.appendChild(label);
            labels.push({ el: label, island });
        }
        lastIslands = islands;
    };

    const positionLabels = (frame: FrameState) => {
        if (labels.length === 0) return;
        const scale = frame.camera.scale;
        // 标题贴着群岛顶部标题带的底线；translateY(-100% - gap) 让标题落在上方行距内
        const band = ISLAND_LABEL_HEIGHT * scale;
        for (const entry of labels) {
            const screen = worldRectToScreen(frame.camera, frame.viewport, entry.island.rect);
            entry.el.style.left = `${screen.x.toFixed(1)}px`;
            entry.el.style.top = `${(screen.y + band).toFixed(1)}px`;
            // 宽度上限 = 本格宽度 + 行间距的 80%，右侧至少留 20% 行距给相邻分组；
            // 这里必须换算成屏幕 px，不能再套 world 坐标下的 40px 下限，否则缩小后会越界压到隔壁标题
            entry.el.style.maxWidth = `${Math.max(1, (entry.island.rect.w + ISLAND_SPACING * 0.8) * scale).toFixed(1)}px`;
        }
    };

    /* ------------------------------ 小地图 ------------------------------ */

    const drawMinimap = (frame: FrameState) => {
        if (!minimap) return;
        const ctx = minimap.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, minimap.width, minimap.height);
        const bounds = frame.bounds;
        minimapProjection = null;
        if (!bounds || bounds.w <= 0 || bounds.h <= 0 || frame.instances.length === 0) return;
        const pad = 24;
        const s = Math.min(
            (minimap.width - 14) / Math.max(bounds.w + pad, 1),
            (minimap.height - 14) / Math.max(bounds.h + pad, 1)
        );
        const ox = minimap.width / 2 - (bounds.x + bounds.w / 2) * s;
        const oy = minimap.height / 2 - (bounds.y + bounds.h / 2) * s;
        minimapProjection = { s, ox, oy };
        const styles = getComputedStyle(document.documentElement);
        ctx.fillStyle = styles.getPropertyValue('--text-muted').trim() || '#7b8490';
        ctx.globalAlpha = 0.28;
        for (const item of frame.instances) {
            ctx.fillRect(
                item.x * s + ox,
                item.y * s + oy,
                Math.max(1.5, item.w * s),
                Math.max(1.5, item.h * s)
            );
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = styles.getPropertyValue('--color-link').trim() || '#4a8cff';
        ctx.lineWidth = 1.4;
        const scale = frame.camera.scale;
        const viewW = frame.viewport.width / scale;
        const viewH = frame.viewport.height / scale;
        ctx.strokeRect(
            (frame.camera.x - viewW / 2) * s + ox,
            (frame.camera.y - viewH / 2) * s + oy,
            viewW * s,
            viewH * s
        );
    };

    const navigateMinimap = (event: PointerEvent) => {
        if (!minimap || !minimapProjection) return;
        const box = minimap.getBoundingClientRect();
        const mx = (event.clientX - box.left) * (minimap.width / Math.max(1, box.width));
        const my = (event.clientY - box.top) * (minimap.height / Math.max(1, box.height));
        engine?.flyToWorld({
            x: (mx - minimapProjection.ox) / minimapProjection.s,
            y: (my - minimapProjection.oy) / minimapProjection.s
        });
    };

    let minimapDragging = false;
    const onMinimapPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        minimapDragging = true;
        minimap?.setPointerCapture?.(event.pointerId);
        navigateMinimap(event);
    };
    const onMinimapPointerMove = (event: PointerEvent) => {
        if (!minimapDragging) return;
        event.preventDefault();
        event.stopPropagation();
        navigateMinimap(event);
    };
    const onMinimapPointerUp = (event: PointerEvent) => {
        if (!minimapDragging) return;
        minimapDragging = false;
        event.stopPropagation();
        try {
            minimap?.releasePointerCapture?.(event.pointerId);
        } catch {
            // pointercancel 后指针已释放
        }
    };

    /* ------------------------------ 帧同步 ------------------------------ */

    const syncStatus = (groupCount: number) => {
        if (!statusLabel) return;
        const base = ARRANGEMENT_LABELS[arrangement];
        const next = fallback ? '静态照片墙' : groupCount > 0 ? `${base} · ${groupCount} 组` : base;
        if (next !== lastStatusText) {
            statusLabel.textContent = next;
            lastStatusText = next;
        }
    };

    const syncFrame = (frame: FrameState) => {
        if (!active) return;
        latestFrame = frame;
        const scale = frame.camera.scale;

        const zoomText = `${Math.round(scale * 100)}%`;
        if (zoomLabel && zoomText !== lastZoomText) {
            zoomLabel.textContent = zoomText;
            lastZoomText = zoomText;
        }

        const metrics = labelCamera(scale, LABEL_ROOM, labelBaseFont);
        const detail = metrics.ratio < LABEL_HIDE_RATIO ? 'off' : metrics.compact ? 'compact' : 'full';
        const labelStyle = `${detail}:${metrics.ratio.toFixed(4)}:${labelBaseFont.toFixed(2)}`;
        if (labelStyle !== lastLabelStyle) {
            canvas.dataset.labelDetail = detail;
            canvas.style.setProperty('--canvas-label-size', `${(labelBaseFont * metrics.ratio).toFixed(2)}px`);
            lastLabelStyle = labelStyle;
        }
        canvas.style.setProperty('--canvas-label-gap', `${(metrics.gap * scale).toFixed(2)}px`);

        const islands = frame.islands;
        if (islands !== lastIslands && (islands.length > 0 || labels.length > 0)) {
            renderLabels(islands);
        }
        positionLabels(frame);

        if (arrangement !== 'wall') drawMinimap(frame);
        syncStatus(arrangement === 'wall' ? 0 : islands.length);
    };

    /* ------------------------------ 工具栏 / Dock ------------------------------ */

    const syncDock = () => {
        if (dock) dock.hidden = fallback;
        canvas.dataset.arrangement = arrangement;
        canvas.dataset.canvasEngine = fallback ? 'fallback' : 'webgl';
        if (minimap) minimap.hidden = fallback || arrangement === 'wall';
        if (hud) hud.hidden = fallback || arrangement === 'wall';
        const tabs = Array.from(dock?.querySelectorAll<HTMLButtonElement>('[data-arrange]') || []);
        const visible = available();
        tabs.forEach((tab) => {
            const value = tab.dataset.arrange as CanvasArrangement;
            const supported = visible.includes(value);
            tab.hidden = !supported;
            const selected = value === arrangement;
            tab.classList.toggle('is-active', selected);
            tab.setAttribute('aria-checked', selected ? 'true' : 'false');
        });
        const shown = tabs.filter((tab) => !tab.hidden);
        if (dockIndicator) {
            const activeTab = shown.find((tab) => tab.classList.contains('is-active')) || null;
            const index = Math.max(0, activeTab ? shown.indexOf(activeTab) : 0);
            dockIndicator.style.setProperty('--dock-index', String(index));
            dockIndicator.style.setProperty('--dock-count', String(Math.max(1, shown.length)));
            if (activeTab) {
                dockIndicator.style.setProperty('--dock-glide-left', `${activeTab.offsetLeft}px`);
                dockIndicator.style.setProperty('--dock-glide-width', `${activeTab.offsetWidth}px`);
            }
        }
        syncStatus(latestFrame && arrangement !== 'wall' ? latestFrame.islands.length : 0);
    };

    /* ------------------------------ 静态降级 ------------------------------ */

    const renderFallbackPhotos = () => {
        if (!fallbackGrid) return;
        fallbackAbort.abort();
        fallbackAbort = new AbortController();
        const fallbackSignal = fallbackAbort.signal;
        const fragment = document.createDocumentFragment();
        for (const photo of photos) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'canvas-fallback-item';
            button.dataset.photoId = photo.id;
            button.style.background = photo.dominantColor || 'var(--gray-100)';
            button.setAttribute('aria-label', photo.title ? `打开 ${photo.title}` : '打开照片');
            const img = document.createElement('img');
            img.src = photo.thumbUrl;
            img.alt = photo.title || '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.draggable = false;
            button.appendChild(img);
            button.addEventListener('click', () => options.onOpen(photo.id), { signal: fallbackSignal });
            fragment.appendChild(button);
        }
        fallbackGrid.replaceChildren(fragment);
    };

    const showFallback = () => {
        if (fallback || destroyed) return;
        fallback = true;
        labelAbort.abort();
        islandLayer?.replaceChildren();
        destroyLabelTips();
        labels = [];
        lastIslands = null;
        minimapProjection = null;
        if (!fallbackEl) {
            fallbackEl = document.createElement('div');
            fallbackEl.className = 'canvas-fallback';
            const note = document.createElement('p');
            note.className = 'canvas-fallback-note';
            note.textContent =
                '当前浏览器没有可用的 WebGL2，漫游画布已切换为静态照片墙。使用最新版 Chrome、Safari 或 Edge 可获得流畅的缩放与漫游。';
            fallbackGrid = document.createElement('div');
            fallbackGrid.className = 'canvas-fallback-grid';
            fallbackEl.append(note, fallbackGrid);
            canvas.appendChild(fallbackEl);
        }
        renderFallbackPhotos();
        syncDock();
    };

    /* ------------------------------ 引擎生命周期 ------------------------------ */

    const ensureEngine = (): PhotoCanvasEngine | null => {
        if (destroyed) return null;
        if (engine) return engine;
        if (fallback) return null;
        if (!isPhotoCanvasSupported()) {
            showFallback();
            return null;
        }
        try {
            engine = new PhotoCanvasEngine(glCanvas, {
                reducedMotion: reducedMotion(),
                onPhotoClick: (photoId) => options.onOpen(photoId),
                onHover: (photoId) => updateCaption(photoId),
                onFrame: (frame) => syncFrame(frame),
                onUnavailable: () => {
                    // 上下文恢复失败：等引擎当前调用栈结束后再销毁并切静态降级
                    window.setTimeout(() => {
                        if (destroyed || !active) return;
                        destroyEngine();
                        showFallback();
                    }, 0);
                }
            });
        } catch {
            engine = null;
            // 构造失败的半成品上下文也主动交还，避免占着 WebGL2 名额
            try {
                glCanvas
                    .getContext('webgl2')
                    ?.getExtension('WEBGL_lose_context')
                    ?.loseContext();
            } catch {
                // 没有成功创建上下文时忽略
            }
            showFallback();
            return null;
        }
        engine.setArrangement(ENGINE_ARRANGEMENT[arrangement]);
        engine.setPhotos(enginePhotos());
        return engine;
    };

    /* ------------------------------ 缩放 / 平移输入 ------------------------------ */

    const viewportCenter = () => {
        const frame = latestFrame;
        return { x: frame ? frame.viewport.width / 2 : canvas.clientWidth / 2, y: frame ? frame.viewport.height / 2 : canvas.clientHeight / 2 };
    };

    const zoomBy = (factor: number) => {
        if (arrangement === 'wall') return;
        engine?.zoomAt(viewportCenter(), factor);
    };

    const localPoint = (event: MouseEvent | WheelEvent) => {
        const box = canvas.getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    };

    /** 滚轮沿用站点习惯：分组视图滚动即缩放；照片墙滚动即平移（锁定 1:1）。 */
    const onWheel = (event: WheelEvent) => {
        if (!active || fallback) return;
        const target = event.target as Element | null;
        if (target?.closest('[data-filter-panel], .canvas-topright')) return;
        event.preventDefault();
        event.stopPropagation();
        if (arrangement === 'wall') {
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, canvas.clientHeight) : 1;
            // 与引擎 wheelAction 一致：滚轮向下 -> 画布向上（内容上移）
            engine?.panBy(-event.deltaX * unit, -event.deltaY * unit);
            return;
        }
        engine?.zoomAt(localPoint(event), Math.exp(-event.deltaY * 0.0015));
    };

    const onKeydown = (event: KeyboardEvent) => {
        if (!active || paused || fallback) return;
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (event.key === 'Escape') {
            // 筛选面板开着时，Esc 先关面板（由 photos-explorer 处理），不退出漫游
            const panel = canvas.querySelector<HTMLElement>('[data-filter-panel]');
            if (panel && !panel.hidden) return;
            options.onExit();
            return;
        }
        const step = 90;
        if (event.key === 'ArrowLeft') engine?.panBy(step, 0);
        else if (event.key === 'ArrowRight') engine?.panBy(-step, 0);
        else if (event.key === 'ArrowUp') engine?.panBy(0, step);
        else if (event.key === 'ArrowDown') engine?.panBy(0, -step);
        else if (event.key === '+' || event.key === '=') {
            if (arrangement === 'wall') return;
            zoomBy(1.2);
        } else if (event.key === '-') {
            if (arrangement === 'wall') return;
            zoomBy(1 / 1.2);
        } else if (event.key === '0') {
            engine?.reset();
            return;
        } else return;
        event.preventDefault();
    };

    /* ------------------------------ 缩放 HUD ------------------------------ */

    let zoomClickTimer = 0;
    let editingZoom = false;
    const setZoomEditor = (open: boolean) => {
        if (!zoomLabel || !zoomInput) return;
        editingZoom = open;
        zoomInput.hidden = !open;
        zoomLabel.hidden = open;
    };
    const openZoomEditor = () => {
        if (!zoomLabel || !zoomInput || arrangement === 'wall' || fallback) return;
        setZoomEditor(true);
        const scale = latestFrame?.camera.scale ?? 1;
        zoomInput.value = String(Math.round(scale * 100));
        zoomInput.focus({ preventScroll: true });
        zoomInput.select();
    };
    const commitZoomEditor = () => {
        if (!zoomInput || !editingZoom) return;
        editingZoom = false;
        const raw = Number.parseFloat(zoomInput.value.replace(/[%％]/g, '').replace(',', '.'));
        setZoomEditor(false);
        if (!Number.isFinite(raw) || raw <= 0 || !latestFrame) return;
        const target = clamp(raw / 100, latestFrame.limits.min, latestFrame.limits.max);
        const factor = target / latestFrame.camera.scale;
        if (Math.abs(factor - 1) < 1e-4) return;
        zoomBy(factor);
    };
    const cancelZoomEditor = () => {
        if (!editingZoom) return;
        setZoomEditor(false);
        if (zoomInput) zoomInput.value = '';
    };

    /* ------------------------------ 监听绑定 ------------------------------ */

    // 捕获阶段先于引擎自己的 wheel 监听器：分组视图缩放、照片墙平移，
    // 避免同一次滚轮既被站点缩放又被引擎当作平移。
    canvas.addEventListener('wheel', onWheel, { passive: false, capture: true, signal });
    window.addEventListener('keydown', onKeydown, { signal });

    const dockTabs = Array.from(dock?.querySelectorAll<HTMLButtonElement>('[data-arrange]') || []);
    for (const tab of dockTabs) {
        tab.addEventListener(
            'click',
            () => {
                const value = tab.dataset.arrange as CanvasArrangement;
                setArrangement(value);
            },
            { signal }
        );
    }

    canvas.querySelectorAll('[data-canvas-zoom-in]').forEach((node) => {
        node.addEventListener('click', () => zoomBy(1.25), { signal });
    });
    canvas.querySelectorAll('[data-canvas-zoom-out]').forEach((node) => {
        node.addEventListener('click', () => zoomBy(1 / 1.25), { signal });
    });

    if (zoomLabel && zoomInput) {
        zoomLabel.addEventListener(
            'click',
            (event) => {
                if (event.detail > 1) return;
                window.clearTimeout(zoomClickTimer);
                zoomClickTimer = window.setTimeout(() => {
                    zoomClickTimer = 0;
                    engine?.reset();
                }, 220);
            },
            { signal }
        );
        zoomLabel.addEventListener(
            'dblclick',
            (event) => {
                event.preventDefault();
                window.clearTimeout(zoomClickTimer);
                zoomClickTimer = 0;
                openZoomEditor();
            },
            { signal }
        );
        zoomLabel.addEventListener(
            'keydown',
            (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                engine?.reset();
            },
            { signal }
        );
        zoomInput.addEventListener(
            'keydown',
            (event) => {
                event.stopPropagation();
                if (event.key === 'Enter') {
                    event.preventDefault();
                    commitZoomEditor();
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelZoomEditor();
                }
            },
            { signal }
        );
        zoomInput.addEventListener('blur', commitZoomEditor, { signal });
    }

    if (minimap) {
        minimap.addEventListener('pointerdown', onMinimapPointerDown, { signal });
        minimap.addEventListener('pointermove', onMinimapPointerMove, { signal });
        minimap.addEventListener('pointerup', onMinimapPointerUp, { signal });
        minimap.addEventListener('pointercancel', onMinimapPointerUp, { signal });
    }

    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => {
                  if (!active) return;
                  if (resizeFrame) return;
                  resizeFrame = requestAnimationFrame(() => {
                      resizeFrame = 0;
                      if (!active) return;
                      refreshLabelBase();
                      // 断点/横竖屏切换会改变 Dock 按钮宽度与位置，
                      // 必须重算滑块；否则 --dock-glide-left/width 停留在旧尺寸。
                      syncDock();
                      if (latestFrame) syncFrame(latestFrame);
                  });
              });
    resizeObserver?.observe(canvas);
    window.addEventListener(
        'resize',
        () => {
            if (!active) return;
            refreshLabelBase();
        },
        { passive: true, signal }
    );

    /* ------------------------------ 对外接口 ------------------------------ */

    const setArrangement = (next: CanvasArrangement) => {
        if (next === arrangement) return;
        if (!available().includes(next)) return;
        arrangement = next;
        if (engine) engine.setArrangement(ENGINE_ARRANGEMENT[next]);
        syncDock();
    };

    const setPhotos = (next: PhotoItem[]) => {
        photos = next;
        photoById = new Map(photos.map((photo) => [photo.id, photo]));
        if (!available().includes(arrangement)) arrangement = 'wall';
        if (fallback) {
            renderFallbackPhotos();
            syncDock();
            return;
        }
        if (engine) {
            engine.setArrangement(ENGINE_ARRANGEMENT[arrangement]);
            engine.setPhotos(enginePhotos());
        }
        syncDock();
    };

    return {
        activate: () => {
            if (destroyed) return;
            active = true;
            paused = false;
            canvas.hidden = false;
            refreshLabelBase();
            if (activateFrame) cancelAnimationFrame(activateFrame);
            // 等一帧拿到完成布局后的视口尺寸再创建引擎，避免一次无效 resize
            activateFrame = requestAnimationFrame(() => {
                activateFrame = 0;
                if (!active || destroyed) return;
                refreshLabelBase();
                if (!ensureEngine()) return;
                // 灯箱可能在首帧 rAF 之前就已打开（?p= 自动打开），
                // 此时不能无条件 resume，否则会在灯箱背后继续渲染。
                if (paused) engine?.pause();
                else engine?.resume();
                syncDock();
            });
        },
        resetCamera: () => {
            if (fallback) {
                fallbackEl?.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
                return;
            }
            engine?.reset();
        },
        deactivate: () => {
            active = false;
            paused = true;
            canvas.hidden = true;
            cancelAnimationFrame(activateFrame);
            activateFrame = 0;
            engine?.pause();
            updateCaption(null);
            minimapDragging = false;
        },
        setPhotos,
        setArrangement,
        getArrangement: () => siteArrangement(),
        pause: () => {
            if (!active || paused) return;
            paused = true;
            engine?.pause();
            updateCaption(null);
        },
        resume: () => {
            if (!active || !paused) return;
            paused = false;
            engine?.resume();
        },
        destroy: () => {
            if (destroyed) return;
            destroyed = true;
            active = false;
            paused = true;
            cancelAnimationFrame(activateFrame);
            activateFrame = 0;
            cancelAnimationFrame(resizeFrame);
            resizeFrame = 0;
            window.clearTimeout(zoomClickTimer);
            destroyLabelTips();
            labelAbort.abort();
            fallbackAbort.abort();
            resizeObserver?.disconnect();
            abort.abort();
            destroyEngine();
            fallbackGrid = null;
            fallbackEl?.remove();
            fallbackEl = null;
            labels = [];
            canvas.remove();
        }
    };
}
