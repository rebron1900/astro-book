/**
 * 漫游画布：全屏拍照墙 / 色谱 / 群岛排列 + 平移缩放 + 动态重排。
 *
 * 与 Afilmory 原版的关系：只对齐交互与信息结构（底部排列 Dock、群岛标签、相机取景），
 * 实现是本仓库自己的 DOM + CSS transform 版本，不引入 WebGL 与任何 AGPL 代码。
 *
 * 性能取向：
 * - 节点一次创建，排列切换只改 left/top/width/height 与相机 transform；
 * - 图片按「是否进入视口」才写入 src，缩略图/原图两级 LOD；
 * - 相机与排列共用一条 rAF 时间线，420ms ease-out，结束即停。
 */
import { thumbHashToDataURL } from 'thumbhash';
import {
    ARRANGEMENT_LABELS,
    availableArrangements,
    buildLayout,
    buildWall,
    wallInstances,
    type CanvasArrangement,
    type CanvasPhoto,
    type IslandLabel,
    type LayoutResult,
    type Rect,
    type WallLayout
} from '../photos/layout';
import { createTippy } from './tippy';
import { LABEL_BASE_FONT, LABEL_HIDE_RATIO, labelCamera } from '../photos/label-scale';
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
    destroy: () => void;
}

type ItemNode = {
    /** 画布上的实例 id（长卷里同一张照片会重复出现） */
    photo: PhotoItem;
    node: HTMLButtonElement;
    img: HTMLImageElement;
    rect: Rect;
    src: 'none' | 'thumb' | 'original';
    hdTimer: number;
};

/**
 * 分组视图的缩放下限：日期视图在照片多、分组多时，适配全景本身就会落到 0.05–0.1。
 * 下限只做兜底，真正的「最远可缩」由 fit 的 85% 决定（见 minGroupedScale）。
 */
const MIN_SCALE = 0.04;
const ANIM_MS = 420;
/** 取景留白与原版 photo-canvas 的 FIT_PADDING 一致（每边 96px） */
const FIT_PADDING = 96;
/** 分组标题占用群岛顶部的固定高度，与原版 ISLAND_LABEL_HEIGHT 一致 */
const LABEL_BAND = 64;
/** 照片墙模式锁定 1:1 相机，不再有小缩放上下限 */
const WALL_SCALE = 1;
/** 照片墙节点安全缓冲区：新图在进入视口前就已经挂载好 */
const WALL_MARGIN = 380;
/** 相机位移累计超过该像素才重新回收/补齐墙面节点，拖动期间几乎零 DOM 增删 */
const WALL_RECONCILE_STEP = 140;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
}

function decodeThumbHash(hash?: string): string {
    if (!hash) return '';
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return thumbHashToDataURL(bytes);
    } catch {
        return '';
    }
}

function dateLabel(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
}

function toCanvasPhoto(photo: PhotoItem, albumTitles: Record<string, string>): CanvasPhoto {
    const width = Number(photo.width) || 0;
    const height = Number(photo.height) || 0;
    const slug = photo.albumSlugs?.[0] || '';
    return {
        id: photo.id,
        aspect: width > 0 && height > 0 ? width / height : 1.5,
        hue: Number.isFinite(photo.hue) ? Number(photo.hue) : 0,
        sat: Number.isFinite(photo.sat) ? Number(photo.sat) : 0,
        light: Number.isFinite(photo.light) ? Number(photo.light) : 0.5,
        dateTaken: photo.dateTaken || '',
        camera: cameraOf(photo),
        album: albumTitles[slug] || slug || ''
    };
}

function layoutOptions(canvas: HTMLElement) {
    const width = Math.max(320, canvas.clientWidth);
    const height = Math.max(320, canvas.clientHeight);
    const tile = clamp(Math.round(Math.min(width, height) * 0.34), 200, 380);
    return {
        tileWidth: tile,
        gap: 8,
        islandGap: Math.round(tile * 0.42),
        labelHeight: LABEL_BAND,
        viewportAspect: width / height
    };
}

export function createCanvasController(canvas: HTMLElement, options: CanvasControllerOptions): CanvasController {
    const world = canvas.querySelector<HTMLElement>('[data-canvas-world]');
    const islandLayer = canvas.querySelector<HTMLElement>('[data-canvas-islands]');
    const zoomLabel = canvas.querySelector<HTMLElement>('[data-canvas-zoom]');
    const zoomInput = canvas.querySelector<HTMLInputElement>('[data-canvas-zoom-input]');
    const minimap = canvas.querySelector<HTMLCanvasElement>('[data-canvas-minimap]');
    const caption = canvas.querySelector<HTMLElement>('[data-canvas-caption]');
    const dock = canvas.querySelector<HTMLElement>('[data-canvas-dock]');
    const dockIndicator = canvas.querySelector<HTMLElement>('[data-dock-indicator]');
    const statusLabel = canvas.querySelector<HTMLElement>('[data-canvas-status]');
    const hud = canvas.querySelector<HTMLElement>('.canvas-hud');
    if (!world) throw new Error('[photo-canvas] world missing');

    // 全屏画布挂到 body：避免被 .book-page 的包含块和过渡动画限制。
    document.body.appendChild(canvas);
    canvas.hidden = true;

    let photos: PhotoItem[] = [];
    let photoById = new Map<string, PhotoItem>();
    let arrangement: CanvasArrangement = 'wall';
    let layout: LayoutResult = { items: [], islands: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
    /** 无限照片墙的周期布局；非照片墙排列时为 null */
    let wall: WallLayout | null = null;
    /** 墙面取实例用的照片快照（避免每帧重复转换） */
    let wallPhotos: CanvasPhoto[] = [];
    /** 分组排列的取景范围 */
    let fitBounds: Rect = { x: 0, y: 0, w: 0, h: 0 };
    let nodes = new Map<string, ItemNode>();
    let active = false;
    let tx = 0;
    let ty = 0;
    let scale = 1;
    let raf = 0;
    let lastFrame = 0;
    let vx = 0;
    let vy = 0;
    let dragging = false;
    let moved = 0;
    let lastX = 0;
    let lastY = 0;
    let pinchDistance = 0;
    let pinchMidX = 0;
    let pinchMidY = 0;
    const pointers = new Map<number, { x: number; y: number }>();
    let lodFrame = 0;
    /** 标题基准字号（px，随根字号变化）与纵向可用世界高度（标题带 + 行间距） */
    let labelBaseFont = LABEL_BASE_FONT;
    let labelRoom = LABEL_BAND + 114;
    let labelGapWorld = 114;
    const available = () => availableArrangements(photos.map((photo) => toCanvasPhoto(photo, options.albumTitles)));

    /**
     * 相机取景始终按整个画布视口计算（与原版 CanvasView 的 fixed inset-0 一致）；
     * 顶部工具条、底部 Dock 只是覆盖在画布上的浮层，不再挤压取景区域。
     *
     * 尺寸缓存：clientWidth/clientHeight 同样是同步布局读取，逐帧调用会让拖动期间
     * 每帧多次强制回流。这里只在 activate / resize / ResizeObserver 时刷新一次，
     * applyCamera / reconcileWall / isVisible 全部读缓存。
     */
    const box = { x: 0, y: 0, w: 200, h: 200 };
    const refreshBox = () => {
        box.w = Math.max(200, canvas.clientWidth);
        box.h = Math.max(200, canvas.clientHeight);
        box.x = 0;
        box.y = 0;
        // 0.74rem 换算成 px：根字号在响应式断点里可能变化，只在激活/resize 时读一次
        const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        labelBaseFont = rootFont * 0.74;
        return box;
    };
    const viewportBox = () => box;

    const boundsOf = () => (fitBounds.w > 0 || fitBounds.h > 0 ? fitBounds : layout.bounds);

    /** 原版 fitRect：可用区域为视口减去每边 FIT_PADDING 后的矩形 */
    const fitScaleOf = (bounds: Rect) => {
        const box = viewportBox();
        return Math.min(
            Math.max(1, box.w - FIT_PADDING * 2) / Math.max(bounds.w, 1),
            Math.max(1, box.h - FIT_PADDING * 2) / Math.max(bounds.h, 1)
        );
    };

    /** 原版 maxScale：缩略图最多放大到 1.5 倍源宽度，避免糊成马赛克 */
    const maxScale = () => {
        const dpr = clamp(Number(window.devicePixelRatio) || 1, 1, 3);
        const columnWidth = Math.max(120, layoutOptions(canvas).tileWidth * 0.84);
        return clamp((600 * 1.5) / (columnWidth * dpr), 1.5, 4);
    };

    /** 取景目标：照片墙回到 1:1 的无限平面中心；分组排列居中框住全部。 */
    const fitTarget = () => {
        const box = viewportBox();
        if (arrangement === 'wall') {
            // 原版 wall 的 home 相机把世界原点放在视口中心下方 64px
            return { tx: box.w / 2, ty: box.h / 2 + 64, scale: 1 };
        }
        const targetScale = clamp(fitScaleOf(boundsOf()), MIN_SCALE, maxScale());
        return { tx: box.w / 2, ty: box.h / 2, scale: targetScale };
    };

    const fitCamera = (animate: boolean) => {
        const target = fitTarget();
        if (!animate) {
            tx = target.tx;
            ty = target.ty;
            scale = target.scale;
            applyCamera();
            return;
        }
        animateCamera({ tx, ty, scale }, target, ANIM_MS);
    };

    /**
     * 相机边界严格对齐原版 clampToBounds：相机中心永远落在 layout.bounds 内，
     * 无论内容比视口大还是小，都不会把画面拖到只剩空白。
     */
    const clampCamera = () => {
        if (arrangement === 'wall') return;
        const box = viewportBox();
        const { w, h } = layout.bounds;
        if (w <= 0 || h <= 0) return;
        const cx = (box.w / 2 - tx) / scale;
        const cy = (box.h / 2 - ty) / scale;
        tx = box.w / 2 - clamp(cx, -w / 2, w / 2) * scale;
        ty = box.h / 2 - clamp(cy, -h / 2, h / 2) * scale;
    };

    let lastZoomText = '';
    let lastLabelValue = '';
    /** force：强制重算墙面节点（首帧、惯性结束、补间结束时用） */
    const applyCamera = (force = false) => {
        // 照片墙锁定 1:1：即使外部动画/惯性把 scale 带到 0.04，也不拿它去铺墙
        if (arrangement === 'wall') scale = WALL_SCALE;
        clampCamera();
        world.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
        const zoomText = `${Math.round(scale * 100)}%`;
        if (zoomLabel && zoomText !== lastZoomText) {
            zoomLabel.textContent = zoomText;
            lastZoomText = zoomText;
        }
        // 分组标题跟随缩放：字号先随比例适度缩小，再受行间距的纵向余量约束；
        // 宽度上限在 renderLabels 里按分组宽度写入，超长标题省略，不侵入相邻分组。
        const labels = labelCamera(scale, labelRoom, labelBaseFont);
        const labelDetail = labels.ratio < LABEL_HIDE_RATIO ? 'off' : labels.compact ? 'compact' : 'full';
        const labelValue = `${labelDetail}:${labels.world.toFixed(4)}:${labels.gap.toFixed(2)}:${labelBaseFont.toFixed(2)}`;
        if (labelValue !== lastLabelValue) {
            canvas.dataset.labelDetail = labelDetail;
            canvas.style.setProperty('--canvas-label-size', `${(labelBaseFont * labels.world).toFixed(2)}px`);
            canvas.style.setProperty('--canvas-label-gap', `${labels.gap.toFixed(2)}px`);
            lastLabelValue = labelValue;
        }
        if (arrangement === 'wall') reconcileWall(force);
        else drawMinimap();
        scheduleLod();
    };

    /**
     * 把同一帧内的多次相机写入合并成一次 rAF：高回报率鼠标/触控板一帧能抛十几个
     * pointermove 或 wheel，直接 applyCamera 会重复写 transform 和 DOM。
     */
    let cameraFrame = 0;
    let cameraForce = false;
    const queueCamera = (force = false) => {
        if (force) cameraForce = true;
        if (cameraFrame) return;
        cameraFrame = requestAnimationFrame(() => {
            cameraFrame = 0;
            const pendingForce = cameraForce;
            cameraForce = false;
            applyCamera(pendingForce);
        });
    };
    const cancelQueuedCamera = () => {
        cancelAnimationFrame(cameraFrame);
        cameraFrame = 0;
        cameraForce = false;
    };

    const minimapProjection = () => {
        if (!minimap || layout.items.length === 0) return null;
        const { w, h } = layout.bounds;
        const pad = 24;
        const s = Math.min((minimap.width - 14) / Math.max(w + pad, 1), (minimap.height - 14) / Math.max(h + pad, 1));
        return { s, ox: minimap.width / 2, oy: minimap.height / 2 };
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
        ctx.globalAlpha = 0.28;
        for (const item of layout.items) {
            ctx.fillRect(
                (item.rect.x - layout.bounds.w / 2) * projection.s + projection.ox,
                (item.rect.y - layout.bounds.h / 2) * projection.s + projection.oy,
                Math.max(1.5, item.rect.w * projection.s),
                Math.max(1.5, item.rect.h * projection.s)
            );
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = styles.getPropertyValue('--color-link').trim() || '#4a8cff';
        ctx.lineWidth = 1.4;
        const box = viewportBox();
        const viewW = box.w / scale;
        const viewH = box.h / scale;
        const centerX = (box.x + box.w / 2 - tx) / scale;
        const centerY = (box.y + box.h / 2 - ty) / scale;
        ctx.strokeRect(
            (centerX - viewW / 2) * projection.s + projection.ox,
            (centerY - viewH / 2) * projection.s + projection.oy,
            viewW * projection.s,
            viewH * projection.s
        );
    };

    // 布局坐标以 bounds 左上角为基准；世界坐标统一以中心为原点。
    const w0 = () => (arrangement === 'wall' ? 0 : layout.bounds.w / 2);
    const h0 = () => (arrangement === 'wall' ? 0 : layout.bounds.h / 2);

    /** 无限照片墙的节点按可见矩形增删；在 applyCamera 里按帧同步。 */
    let reconcileWall: (force?: boolean) => void = () => {};

    const isVisible = (rect: Rect, margin = 240) => {
        const screenX = rect.x - w0();
        const screenY = rect.y - h0();
        const left = screenX * scale + tx;
        const top = screenY * scale + ty;
        const box = viewportBox();
        return (
            left + rect.w * scale > box.x - margin &&
            left < box.x + box.w + margin &&
            top + rect.h * scale > box.y - margin &&
            top < box.y + box.h + margin
        );
    };

    const scheduleLod = () => {
        if (lodFrame) return;
        lodFrame = requestAnimationFrame(() => {
            lodFrame = 0;
            updateLod();
        });
    };

    const updateLod = () => {
        for (const entry of nodes.values()) {
            // 缩回去以后把已经加载的原图换回缩略图，避免整面墙一直占着大图内存
            if (entry.src === 'original' && scale < 1.2) {
                entry.img.src = entry.img.dataset.src || '';
                entry.src = 'thumb';
                window.clearTimeout(entry.hdTimer);
                entry.hdTimer = 0;
            }
            // 墙面节点提前 380px 挂载，图片也同步提前加载，避免拖到才现出空白
            const visible = isVisible(entry.rect, arrangement === 'wall' ? WALL_MARGIN : 240);
            if (!visible) continue;
            if (entry.src === 'none') {
                entry.img.src = entry.img.dataset.src || '';
                entry.src = 'thumb';
            }
            if (scale >= 1.45 && entry.src === 'thumb' && entry.img.dataset.original) {
                if (!entry.hdTimer) {
                    entry.hdTimer = window.setTimeout(() => {
                        entry.hdTimer = 0;
                        if (!active || entry.src !== 'thumb') return;
                        entry.img.src = entry.img.dataset.original || entry.img.dataset.src || '';
                        entry.src = 'original';
                    }, 220);
                }
            }
        }
    };

    const ensureNode = (itemId: string, photo: PhotoItem): ItemNode => {
        const existing = nodes.get(itemId);
        if (existing) return existing;
        const node = document.createElement('button');
        node.type = 'button';
        node.className = 'canvas-item';
        node.dataset.photoId = photo.id;
        node.dataset.canvasItem = itemId;
        const ph = document.createElement('span');
        ph.className = 'canvas-ph';
        const hash = decodeThumbHash(photo.thumbHash);
        if (hash) ph.style.backgroundImage = `url("${hash}")`;
        const img = document.createElement('img');
        img.className = 'canvas-img';
        img.alt = photo.title || '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.draggable = false;
        img.dataset.src = photo.thumbUrl;
        img.dataset.original = photo.originalUrl;
        const cap = document.createElement('span');
        cap.className = 'canvas-cap';
        cap.textContent = photo.title || '';
        node.append(ph, img, cap);
        node.addEventListener('click', (event) => {
            event.stopPropagation();
            if (moved < 6) options.onOpen(photo.id);
        });
        node.addEventListener('pointerenter', () => {
            if (!caption) return;
            caption.hidden = false;
            caption.textContent = [dateLabel(photo), cameraOf(photo)].filter(Boolean).join(' · ');
        });
        node.addEventListener('pointerleave', () => {
            if (caption) caption.hidden = true;
        });
        world.appendChild(node);
        const entry: ItemNode = {
            photo,
            node,
            img,
            rect: { x: 0, y: 0, w: 0, h: 0 },
            src: 'none',
            hdTimer: 0
        };
        nodes.set(itemId, entry);
        return entry;
    };

    const setNodeRect = (entry: ItemNode, rect: Rect) => {
        entry.rect = rect;
        entry.node.style.left = `${(rect.x - w0()).toFixed(1)}px`;
        entry.node.style.top = `${(rect.y - h0()).toFixed(1)}px`;
        entry.node.style.width = `${rect.w.toFixed(1)}px`;
        entry.node.style.height = `${rect.h.toFixed(1)}px`;
    };

    const focusIsland = (island: IslandLabel) => {
        const box = viewportBox();
        // 与原版 flyToIsland 一致：fitRect(FIT_PADDING 96) 后再夹到当前缩放上下限
        const targetScale = clamp(
            Math.min(
                Math.max(1, box.w - FIT_PADDING * 2) / Math.max(island.rect.w, 1),
                Math.max(1, box.h - FIT_PADDING * 2) / Math.max(island.rect.h, 1)
            ),
            minGroupedScale(),
            maxScale()
        );
        const worldX = island.rect.x + island.rect.w / 2 - w0();
        const worldY = island.rect.y + island.rect.h / 2 - h0();
        animateCamera(
            { tx, ty, scale },
            { tx: box.w / 2 - worldX * targetScale, ty: box.h / 2 - worldY * targetScale, scale: targetScale },
            ANIM_MS
        );
    };

    /** 上次 reconcile 时的相机位置；null 表示必须全量重算（首帧/重建后） */
    let lastReconcile: { tx: number; ty: number; scale: number } | null = null;

    /**
     * 只保留（并补齐）与可视矩形相交的墙面节点，避免预铺整张平面。
     * 位移阈值触发：单次拖动期间最多每 140px 增删一次节点，其余帧只走 transform 合成。
     */
    reconcileWall = (force = false) => {
        if (!wall || arrangement !== 'wall') return;
        if (
            !force &&
            lastReconcile &&
            Math.abs(tx - lastReconcile.tx) < WALL_RECONCILE_STEP &&
            Math.abs(ty - lastReconcile.ty) < WALL_RECONCILE_STEP &&
            Math.abs(scale - lastReconcile.scale) < 0.02
        )
            return;
        // 兜底：墙面只允许 1:1；并限制单帧实例数，避免异常缩放把 DOM 塞爆
        const renderScale = arrangement === 'wall' ? WALL_SCALE : scale;
        lastReconcile = { tx, ty, scale: renderScale };
        const view = viewportBox();
        const margin = WALL_MARGIN / Math.max(renderScale, 0.35);
        const rect: Rect = {
            x: (view.x - tx) / renderScale - margin,
            y: (view.y - ty) / renderScale - margin,
            w: view.w / renderScale + margin * 2,
            h: view.h / renderScale + margin * 2
        };
        const MAX_WALL_INSTANCES = 160;
        const allInstances = wallInstances(wall, wallPhotos, rect);
        const instances = allInstances.length > MAX_WALL_INSTANCES ? allInstances.slice(0, MAX_WALL_INSTANCES) : allInstances;
        const keep = new Set(instances.map((instance) => instance.key));
        for (const [key, entry] of [...nodes]) {
            if (keep.has(key)) continue;
            window.clearTimeout(entry.hdTimer);
            entry.node.remove();
            nodes.delete(key);
        }
        for (const instance of instances) {
            const photo = photoById.get(instance.photoId);
            if (!photo) continue;
            const entry = ensureNode(instance.key, photo);
            if (!entry.node.style.left || entry.rect.x !== instance.rect.x || entry.rect.y !== instance.rect.y) {
                setNodeRect(entry, instance.rect);
            }
        }
    };

    let islandTips: Array<ReturnType<typeof createTippy>[number]> = [];
    const renderLabels = (result: LayoutResult) => {
        if (!islandLayer) return;
        islandTips.forEach((tip) => tip.destroy());
        islandTips = [];
        const order = options.getSortOrder();
        islandLayer.replaceChildren();
        result.islands.map((island) => {
            // 两行标题：第一行分组名，第二行「张数 + 时间跨度 + 排序切换」
            const label = document.createElement('div');
            label.className = 'canvas-island-label';
            label.style.left = `${(island.rect.x - w0()).toFixed(1)}px`;
            label.style.top = `${(island.rect.y + LABEL_BAND - h0()).toFixed(1)}px`;
            // 宽度不超过自己这一格 + 行间距的 80%：右侧永远留出至少 20% 行间距，
            // 同一行相邻分组的标题不会碰到，超长标题交给省略号。
            label.style.maxWidth = `${Math.max(40, island.rect.w + labelGapWorld * 0.8).toFixed(1)}px`;

            const head = document.createElement('div');
            head.className = 'canvas-island-head';

            const focus = document.createElement('button');
            focus.type = 'button';
            focus.className = 'canvas-island-focus';
            focus.setAttribute('aria-label', `聚焦「${island.label}」分组，${island.count} 张照片`);
            const name = document.createElement('span');
            name.className = 'canvas-island-name';
            // 日期分组在全景/小缩放时只显示「YY.MM」，比「2026 年 12 月」更不容易被截成不带月份的「2026 年…」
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
            focus.addEventListener('click', (event) => {
                event.stopPropagation();
                focusIsland(island);
            });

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
            sort.addEventListener('pointerdown', (event) => event.stopPropagation());
            sort.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                options.onSortToggle();
            });

            islandTips.push(...createTippy(sort, { content: sortLabel, placement: 'top', touch: false, zIndex: 100001, appendTo: () => document.body }));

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
            sub.addEventListener('click', (event) => {
                event.stopPropagation();
                focusIsland(island);
            });

            label.append(head, sub);
            islandLayer.appendChild(label);
        });
    };

    const stopAnimation = () => {
        cancelAnimationFrame(raf);
        raf = 0;
    };

    const animateCamera = (from: { tx: number; ty: number; scale: number }, to: typeof from, duration: number) => {
        stopAnimation();
        const start = performance.now();
        const step = (now: number) => {
            const t = Math.min(1, (now - start) / duration);
            const k = easeOutCubic(t);
            tx = from.tx + (to.tx - from.tx) * k;
            ty = from.ty + (to.ty - from.ty) * k;
            scale = from.scale + (to.scale - from.scale) * k;
            applyCamera();
            if (t < 1) raf = requestAnimationFrame(step);
            else {
                raf = 0;
                applyCamera(true);
            }
        };
        raf = requestAnimationFrame(step);
    };

    /** 排列切换：位置/尺寸与相机一起插值，避免「先跳后飞」。 */
    const applyLayout = (result: LayoutResult, animate: boolean) => {
        layout = result;
        const liveIds = new Set(result.items.map((item) => item.id));
        // 清掉上一轮排列留下的节点（照片墙长卷切换排列时尤其多）
        for (const [id, entry] of [...nodes]) {
            if (liveIds.has(id)) continue;
            window.clearTimeout(entry.hdTimer);
            entry.node.remove();
            nodes.delete(id);
        }
        const fromRects = new Map<string, Rect>();
        for (const [id, entry] of nodes) fromRects.set(id, { ...entry.rect });

        const entries: Array<{ entry: ItemNode; from: Rect; to: Rect }> = [];
        for (const item of result.items) {
            const photo = photoById.get(item.photoId || item.id);
            if (!photo) continue;
            const entry = ensureNode(item.id, photo);
            const from = fromRects.get(item.id) || { ...item.rect };
            entries.push({ entry, from, to: { ...item.rect } });
        }

        renderLabels(result);

        stopAnimation();
        if (!animate) {
            for (const { entry, to } of entries) setNodeRect(entry, to);
            applyCamera();
            return;
        }

        const fromCamera = { tx, ty, scale };
        const toCamera = fitTarget();
        const start = performance.now();
        const step = (now: number) => {
            const t = Math.min(1, (now - start) / ANIM_MS);
            const k = easeOutCubic(t);
            for (const { entry, from, to } of entries) {
                setNodeRect(entry, {
                    x: from.x + (to.x - from.x) * k,
                    y: from.y + (to.y - from.y) * k,
                    w: from.w + (to.w - from.w) * k,
                    h: from.h + (to.h - from.h) * k
                });
            }
            tx = fromCamera.tx + (toCamera.tx - fromCamera.tx) * k;
            ty = fromCamera.ty + (toCamera.ty - fromCamera.ty) * k;
            scale = fromCamera.scale + (toCamera.scale - fromCamera.scale) * k;
            applyCamera();
            if (t < 1) raf = requestAnimationFrame(step);
            else {
                raf = 0;
                applyCamera(true);
            }
        };
        raf = requestAnimationFrame(step);
    };

    const rebuild = (animate: boolean) => {
        photoById = new Map(photos.map((photo) => [photo.id, photo]));
        const converted = photos.map((photo) => toCanvasPhoto(photo, options.albumTitles));
        const opts = layoutOptions(canvas);
        labelRoom = opts.labelHeight + opts.islandGap;
        labelGapWorld = opts.islandGap;
        const box = viewportBox();
        if (arrangement === 'wall') {
            // 无限照片墙：只建周期布局，节点按可视矩形懒加载（四向都不设边界）
            stopAnimation();
            wall = buildWall(converted, opts, { w: box.w * 1.15, h: box.h * 1.05 });
            wallPhotos = converted;
            fitBounds = { x: 0, y: 0, w: 0, h: 0 };
            for (const entry of nodes.values()) {
                window.clearTimeout(entry.hdTimer);
                entry.node.remove();
            }
            nodes.clear();
            layout = { items: [], islands: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };
            islandLayer?.replaceChildren();
            // 节点已清空：下一次 reconcileWall 必须全量补齐
            lastReconcile = null;
            // 直接从分类模式的缩放态落位到 1:1 home 相机，绝不拿 0.18 的 scale 去铺墙
            fitCamera(false);
            syncDock();
            return;
        }
        wall = null;
        const result = buildLayout(converted, arrangement, { ...opts, sortOrder: options.getSortOrder() });
        fitBounds = result.bounds;
        applyLayout(result, animate);
        if (!animate) fitCamera(false);
        syncDock();
    };

    const syncDock = () => {
        if (!dock) return;
        const tabs = Array.from(dock.querySelectorAll<HTMLButtonElement>('[data-arrange]'));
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
        if (statusLabel) {
            const base = ARRANGEMENT_LABELS[arrangement];
            const groupCount = arrangement === 'wall' ? 0 : layout.islands.length;
            statusLabel.textContent = groupCount > 0 ? `${base} · ${groupCount} 组` : base;
        }
        if (minimap) minimap.hidden = arrangement === 'wall';
        // 照片墙锁定 1:1，缩放条没有意义（+/− 也会被忽略），与隐藏的小地图一致
        if (hud) hud.hidden = arrangement === 'wall';
        canvas.dataset.arrangement = arrangement;
    };

    const setArrangement = (next: CanvasArrangement) => {
        if (next === arrangement) return;
        if (!available().includes(next)) return;
        arrangement = next;
        rebuild(active);
    };

    /** 分组排列的最远缩放：与原版一致，最多缩到取景的 85%；但不得低于全局最小缩放 */
    const minGroupedScale = () =>
        Math.max(MIN_SCALE, Math.min(fitScaleOf(boundsOf()), maxScale()) * 0.85);

    /** 照片墙锁定 1:1，不进入 clamp；分组排列按取景与缩略图上限夹取 */
    const clampScale = (value: number) =>
        arrangement === 'wall' ? WALL_SCALE : clamp(value, minGroupedScale(), maxScale());

    /** 照片墙模式固定 1:1：任何缩放入口（滚轮、捏合、快捷键、HUD）都直接忽略 */
    const zoomAt = (clientX: number, clientY: number, factor: number) => {
        if (arrangement === 'wall') return;
        const view = viewportBox();
        const mx = clientX - view.x;
        const my = clientY - view.y;
        const worldX = (mx - tx) / scale;
        const worldY = (my - ty) / scale;
        scale = clampScale(scale * factor);
        tx = mx - worldX * scale;
        ty = my - worldY * scale;
        queueCamera();
    };

    const stopInertia = () => {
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
            const expectedX = tx;
            const expectedY = ty;
            vx *= 0.94;
            vy *= 0.94;
            applyCamera();
            // 只有真的被边界挡住（位置被回写）才清掉速度，否则保持原来的轻微惯性
            if (Math.abs(tx - expectedX) > 0.5) vx = 0;
            if (Math.abs(ty - expectedY) > 0.5) vy = 0;
            if (Math.abs(vx) > 0.02 || Math.abs(vy) > 0.02) raf = requestAnimationFrame(step);
            else {
                raf = 0;
                // 惯性落地后补一次全量回收，避免阈值内残留的节点挂在很远的地方
                if (arrangement === 'wall') reconcileWall(true);
            }
        };
        raf = requestAnimationFrame(step);
    };

    const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        const target = event.target as Element | null;
        if (
            target?.closest(
                '[data-canvas-dock], [data-filter-panel], .canvas-hud, .canvas-rail, .canvas-topbar, .canvas-topright, .canvas-minimap, .canvas-island-label, .canvas-credit, .canvas-credit-toggle'
            )
        )
            return;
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
            if (pinchDistance > 0 && arrangement !== 'wall') zoomAt(midX, midY, distance / pinchDistance);
            // 照片墙锁定 1:1：双指只做平移，不缩放
            tx += midX - pinchMidX;
            ty += midY - pinchMidY;
            pinchDistance = distance;
            pinchMidX = midX;
            pinchMidY = midY;
            queueCamera();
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
        queueCamera();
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
        const target = event.target as Element | null;
        // 筛选面板和右上工具条内部自己处理滚动/点击，不能把滚轮当成画布缩放
        if (target?.closest('[data-filter-panel], .canvas-topright')) return;
        event.preventDefault();
        if (arrangement === 'wall') {
            // 照片墙固定 1:1：滚轮改成跟随手势平滑平移画布（触控板双指即上下左右拖动）
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportBox().h : 1;
            tx -= event.deltaX * unit;
            ty -= event.deltaY * unit;
            vx = 0;
            vy = 0;
            queueCamera();
            return;
        }
        zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * 0.0015));
    };

    const onKeydown = (event: KeyboardEvent) => {
        if (!active) return;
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
        if (event.key === 'ArrowLeft') tx += step;
        else if (event.key === 'ArrowRight') tx -= step;
        else if (event.key === 'ArrowUp') ty += step;
        else if (event.key === 'ArrowDown') ty -= step;
        else if ((event.key === '+' || event.key === '=') && arrangement !== 'wall') {
            const view = viewportBox();
            zoomAt(view.x + view.w / 2, view.y + view.h / 2, 1.2);
            return;
        } else if (event.key === '-' && arrangement !== 'wall') {
            const view = viewportBox();
            zoomAt(view.x + view.w / 2, view.y + view.h / 2, 1 / 1.2);
            return;
        } else if (event.key === '0') {
            fitCamera(true);
            return;
        } else return;
        event.preventDefault();
        applyCamera();
    };

    let resizeFrame = 0;
    const onResize = () => {
        if (!active) return;
        if (resizeFrame) return;
        // 等一帧让浏览器完成布局，再刷新尺寸缓存并重建
        resizeFrame = requestAnimationFrame(() => {
            resizeFrame = 0;
            if (!active) return;
            refreshBox();
            rebuild(false);
        });
    };

    const navigateMinimap = (event: PointerEvent) => {
        if (!minimap) return;
        const projection = minimapProjection();
        if (!projection) return;
        const box = minimap.getBoundingClientRect();
        const mx = (event.clientX - box.left) * (minimap.width / Math.max(1, box.width));
        const my = (event.clientY - box.top) * (minimap.height / Math.max(1, box.height));
        // 小地图绘制以布局中心为原点，所以这里不能再加 w0()/h0()，否则整张画布偏移半屏
        const worldX = (mx - projection.ox) / projection.s;
        const worldY = (my - projection.oy) / projection.s;
        const view = viewportBox();
        tx = view.x + view.w / 2 - worldX * scale;
        ty = view.y + view.h / 2 - worldY * scale;
        applyCamera();
    };

    let minimapDragging = false;
    const onMinimapPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        minimapDragging = true;
        // 点下去就接管相机：先停掉进行中的补间/惯性，避免和点击位置抢镜头
        stopAnimation();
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
            // 指针已经释放（pointercancel 后）时忽略
        }
    };

    // 视口尺寸变化（含系统缩放、地址栏收起、分屏拖动）统一走 ResizeObserver
    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => {
                  refreshBox();
                  onResize();
              });
    resizeObserver?.observe(canvas);

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('resize', onResize, { passive: true });
    if (minimap) {
        minimap.addEventListener('pointerdown', onMinimapPointerDown);
        minimap.addEventListener('pointermove', onMinimapPointerMove);
        minimap.addEventListener('pointerup', onMinimapPointerUp);
        minimap.addEventListener('pointercancel', onMinimapPointerUp);
    }

    const dockTabs = Array.from(dock?.querySelectorAll<HTMLButtonElement>('[data-arrange]') || []);
    for (const tab of dockTabs) {
        tab.addEventListener('click', () => {
            const value = tab.dataset.arrange as CanvasArrangement;
            setArrangement(value);
        });
    }

    canvas.querySelectorAll('[data-canvas-zoom-in]').forEach((node) => {
        node.addEventListener('click', () => {
            const view = viewportBox();
            zoomAt(view.x + view.w / 2, view.y + view.h / 2, 1.25);
        });
    });
    canvas.querySelectorAll('[data-canvas-zoom-out]').forEach((node) => {
        node.addEventListener('click', () => {
            const view = viewportBox();
            zoomAt(view.x + view.w / 2, view.y + view.h / 2, 1 / 1.25);
        });
    });
    // 缩放数字：单击居中，双击原地输入百分比（220ms 区分，双击不会先触发居中）
    let zoomClickTimer = 0;
    let editingZoom = false;
    const setZoomEditor = (open: boolean) => {
        if (!zoomLabel || !zoomInput) return;
        editingZoom = open;
        zoomInput.hidden = !open;
        zoomLabel.hidden = open;
    };
    const openZoomEditor = () => {
        if (!zoomLabel || !zoomInput || arrangement === 'wall') return;
        setZoomEditor(true);
        zoomInput.value = String(Math.round(scale * 100));
        zoomInput.focus({ preventScroll: true });
        zoomInput.select();
    };
    const commitZoomEditor = () => {
        if (!zoomInput || !editingZoom) return;
        editingZoom = false;
        const raw = Number.parseFloat(zoomInput.value.replace(/[%％]/g, '').replace(',', '.'));
        setZoomEditor(false);
        if (!Number.isFinite(raw) || raw <= 0) return;
        const view = viewportBox();
        const target = clamp(raw / 100, minGroupedScale(), maxScale());
        zoomAt(view.x + view.w / 2, view.y + view.h / 2, target / scale);
        applyCamera(true);
    };
    const cancelZoomEditor = () => {
        if (!editingZoom) return;
        setZoomEditor(false);
        if (zoomInput) zoomInput.value = '';
    };
    if (zoomLabel && zoomInput) {
        zoomLabel.addEventListener('click', (event) => {
            if (event.detail > 1) return;
            window.clearTimeout(zoomClickTimer);
            zoomClickTimer = window.setTimeout(() => {
                zoomClickTimer = 0;
                fitCamera(true);
            }, 220);
        });
        zoomLabel.addEventListener('dblclick', (event) => {
            event.preventDefault();
            window.clearTimeout(zoomClickTimer);
            zoomClickTimer = 0;
            openZoomEditor();
        });
        zoomLabel.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            fitCamera(true);
        });
        zoomInput.addEventListener('keydown', (event) => {
            event.stopPropagation();
            if (event.key === 'Enter') {
                event.preventDefault();
                commitZoomEditor();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                cancelZoomEditor();
            }
        });
        zoomInput.addEventListener('blur', commitZoomEditor);
    }

    return {
        resetCamera: () => fitCamera(true),
        activate: () => {
            active = true;
            canvas.hidden = false;
            if (!available().includes(arrangement)) arrangement = 'wall';
            refreshBox();
            // 等一帧拿到完成布局后的视口尺寸再建相机，避免一次无效重建
            requestAnimationFrame(() => {
                if (!active) return;
                refreshBox();
                rebuild(false);
            });
        },
        deactivate: () => {
            active = false;
            canvas.hidden = true;
            stopInertia();
            minimapDragging = false;
            pointers.clear();
            dragging = false;
            pinchDistance = 0;
        },
        setPhotos: (next) => {
            photos = next;
            if (!active) return;
            if (!available().includes(arrangement)) arrangement = 'wall';
            rebuild(false);
        },
        setArrangement,
        getArrangement: () => arrangement,
        destroy: () => {
            active = false;
            stopInertia();
            cancelQueuedCamera();
            cancelAnimationFrame(resizeFrame);
            resizeFrame = 0;
            resizeObserver?.disconnect();
            cancelAnimationFrame(lodFrame);
            lodFrame = 0;
            for (const entry of nodes.values()) window.clearTimeout(entry.hdTimer);
            nodes.clear();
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
                minimap.removeEventListener('pointerup', onMinimapPointerUp);
                minimap.removeEventListener('pointercancel', onMinimapPointerUp);
            }
            world.replaceChildren();
            canvas.remove();
        }
    };
}
