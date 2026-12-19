/**
 * 漫游画布：WebGL2 引擎（`@afilmory/photo-canvas`，MIT）负责照片块渲染，
 * DOM 只保留工具条、Dock、缩放 HUD、小地图与分组标题覆盖层。
 *
 * 引擎负责：照片纹理图集 / ThumbHash 占位 / LOD 缩略图 / 平移缩放惯性 /
 * 排列过渡 / 点击与悬停命中 / 相机取景。
 * 本文件只做编排：生命周期状态机、排列与排序、帧同步与键鼠习惯；
 * 标题层 / 小地图 / 缩放滑杆 / 降级网格分别在 ./labels、./minimap、
 * ./zoom-slider、./fallback-grid。
 */
import {
    ISLAND_LABEL_HEIGHT,
    ISLAND_SPACING,
    PhotoCanvasEngine,
    isPhotoCanvasSupported,
    type Arrangement,
    type CanvasPhoto as EnginePhoto,
    type FrameState,
    type Island
} from '../../vendor/photo-canvas';
import { ARRANGEMENT_LABELS, type CanvasArrangement } from '../../photos/arrangements';
import { LABEL_BASE_FONT } from '../../photos/label-scale';
import { cameraOf, dateLabel } from '../../photos/meta';
import { decodeThumbHash } from '../../photos/thumbhash';
import type { PhotoItem } from '../../photos/types';
import { createFallbackGrid } from './fallback-grid';
import { createIslandLabels } from './labels';
import { labelDomDiff, labelStyleFor, type LabelStyle } from './label-style';
import { createLiveBadges } from './live-badges';
import { createLiveVideo } from './live-video';
import { createMinimap } from './minimap';
import { createZoomHud } from './zoom-hud';
import { createZoomSlider } from './zoom-slider';
import { getCachedRating, ratingBucketOf } from '../photo-ratings';

export interface CanvasControllerOptions {
    /** 分组视图点击时附带该分组内按画布顺序排列的照片 id；其余情况不传，回退全部筛选结果 */
    onOpen: (photoId: string, scopePhotoIds?: string[]) => void;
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

type RenderMode = 'engine' | 'fallback';

/**
 * 画布生命周期显式化：可见性（idle/hidden/paused/active）与渲染方式
 * （engine/fallback）合成一个判别联合，取代散落的 active/paused/fallback/destroyed。
 */
type CanvasLifecycle =
    | { kind: 'idle'; render: RenderMode }
    | { kind: 'hidden'; render: RenderMode }
    | { kind: 'paused'; render: RenderMode }
    | { kind: 'active'; render: RenderMode }
    | { kind: 'destroyed' };

/** 标题可用世界高度：群岛标题带 + 行间距（与 vendor scene.ts 常量对齐） */
const LABEL_ROOM = ISLAND_LABEL_HEIGHT + ISLAND_SPACING;

const ENGINE_ARRANGEMENT: Record<CanvasArrangement, Arrangement> = {
    wall: 'wall',
    color: 'color',
    date: 'month',
    camera: 'camera',
    album: 'album',
    tag: 'tag',
    rating: 'rating'
};

const reducedMotion = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createCanvasController(canvas: HTMLElement, options: CanvasControllerOptions): CanvasController {
    const glCanvas = canvas.querySelector<HTMLCanvasElement>('[data-canvas-gl]');
    const islandLayer = canvas.querySelector<HTMLElement>('[data-canvas-islands]');
    const badgeLayer = canvas.querySelector<HTMLElement>('[data-canvas-badges]');
    let videoLayer = canvas.querySelector<HTMLElement>('[data-canvas-videos]');
    if (!videoLayer) {
        videoLayer = document.createElement('div');
        videoLayer.className = 'canvas-live-videos';
        videoLayer.dataset.canvasVideos = '';
        videoLayer.setAttribute('aria-hidden', 'true');
        canvas.appendChild(videoLayer);
    }
    const zoomLabel = canvas.querySelector<HTMLElement>('[data-canvas-zoom]');
    const zoomInput = canvas.querySelector<HTMLInputElement>('[data-canvas-zoom-input]');
    const minimapEl = canvas.querySelector<HTMLCanvasElement>('[data-canvas-minimap]');
    const zoomSliderEl = canvas.querySelector<HTMLElement>('[data-canvas-zoom-slider]');
    const zoomTrackEl = canvas.querySelector<HTMLElement>('[data-canvas-zoom-track]');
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

    let lifecycle: CanvasLifecycle = { kind: 'idle', render: 'engine' };
    let photos: PhotoItem[] = [];
    let photoById = new Map<string, PhotoItem>();
    let arrangement: CanvasArrangement = 'wall';
    let engine: PhotoCanvasEngine | null = null;
    let latestFrame: FrameState | null = null;
    let activateFrame = 0;
    let resizeFrame = 0;
    let labelBaseFont = LABEL_BASE_FONT;
    let lastIslands: Island[] | null = null;
    let lastLabelStyle: LabelStyle | null = null;
    let lastAppliedFontSize = 0;
    let lastCameraVersion = -1;
    let lastCaptionId: string | null | undefined;
    let lastStatusText = '';

    const destroyed = () => lifecycle.kind === 'destroyed';
    /** 当前渲染方式；销毁后固定为 engine（不会再渲染）。 */
    const currentRender = (): RenderMode => (lifecycle.kind === 'destroyed' ? 'engine' : lifecycle.render);
    /** 只切换渲染方式，保留可见性状态。 */
    const withRender = (render: RenderMode): CanvasLifecycle =>
        lifecycle.kind === 'destroyed' ? lifecycle : { ...lifecycle, render };
    /** 画布当前是否在页面上可见（激活或灯箱暂停），对应旧 `active`。 */
    const visible = () => lifecycle.kind === 'active' || lifecycle.kind === 'paused';
    /** 引擎是否应该继续渲染，对应旧 `active && !paused`。 */
    const running = () => lifecycle.kind === 'active';
    const isFallback = () => lifecycle.kind !== 'destroyed' && lifecycle.render === 'fallback';

    const labels = createIslandLabels({
        layer: islandLayer,
        getSortOrder: options.getSortOrder,
        onSortToggle: options.onSortToggle,
        focusIsland: (key) => engine?.flyToIsland(key)
    });
    const minimap = minimapEl ? createMinimap({ canvas: minimapEl, flyToWorld: (point) => engine?.flyToWorld(point) }) : null;
    const liveBadges = createLiveBadges({ layer: badgeLayer });
    const liveVideo = createLiveVideo({
        layer: videoLayer,
        getPhoto: (photoId) => photoById.get(photoId),
        onPlaybackState: (photoId, state) => liveBadges.setPlaybackState(photoId, state)
    });
    const fallbackGrid = createFallbackGrid({ canvas, onOpen: (photoId) => options.onOpen(photoId) });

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
        if (photos.some((photo) => Array.isArray(photo.tags) && photo.tags.length > 0)) list.push('tag');
        list.push('rating');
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
            tags: Array.isArray(photo.tags) ? photo.tags : [],
            place: photo.city || null,
            album: album || null,
            rating: ratingBucketOf(getCachedRating(photo.id))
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
        if (!caption || photoId === lastCaptionId) return;
        lastCaptionId = photoId;
        const photo = photoId ? photoById.get(photoId) : undefined;
        if (!photo) {
            caption.hidden = true;
            return;
        }
        caption.hidden = false;
        caption.textContent = [photo.title || '', dateLabel(photo), cameraOf(photo)].filter(Boolean).join(' · ');
    };

    /* ------------------------------ 帧同步 ------------------------------ */

    const syncStatus = (groupCount: number) => {
        if (!statusLabel) return;
        const base = ARRANGEMENT_LABELS[arrangement];
        // 回退态也按普通照片墙显示，不在顶部额外解释降级原因
        const next = groupCount > 0 ? `${base} · ${groupCount} 组` : base;
        if (next !== lastStatusText) {
            statusLabel.textContent = next;
            lastStatusText = next;
        }
    };

    const zoomHud = createZoomHud({
        label: zoomLabel,
        input: zoomInput,
        zoomable: () => !isFallback(),
        getScale: () => latestFrame?.camera.scale ?? 1,
        getLimits: () => latestFrame?.limits ?? null,
        zoomBy: (factor) => {
            engine?.zoomAt(viewportCenter(), factor);
        },
        reset: () => engine?.reset()
    });

    const zoomSlider = createZoomSlider({
        root: zoomSliderEl,
        track: zoomTrackEl,
        zoomable: () => !isFallback(),
        getLimits: () => latestFrame?.limits ?? null,
        getScale: () => latestFrame?.camera.scale ?? 1,
        zoomBy: (factor) => {
            engine?.zoomAt(viewportCenter(), factor);
        }
    });

    const syncFrame = (frame: FrameState) => {
        if (!visible()) return;
        latestFrame = frame;
        // 角标只遍历有视频的实例；放在早退之前，清单/实例变化但相机未动时也能刷新
        liveBadges.position(frame);
        // 播放中的 hover 视频跟随同一套投影矩形；无播放时只记录帧引用
        liveVideo.position(frame);
        if (frame.cameraVersion === lastCameraVersion && frame.islands === lastIslands) return;
        lastCameraVersion = frame.cameraVersion;
        const scale = frame.camera.scale;

        zoomHud.setText(`${Math.round(scale * 100)}%`);
        // 竖向滑杆跟随真实比例；拖动期间由滑杆自己保持跟手
        zoomSlider.sync(scale, frame.limits);

        const nextStyle = labelStyleFor(scale, LABEL_ROOM, labelBaseFont);
        const diff = labelDomDiff(lastLabelStyle, nextStyle);
        if (diff.detail) {
            canvas.dataset.labelDetail = nextStyle.detail;
            // compact/off 会把排序按钮 display:none，先收起共享 tooltip 免残留
            labels.hideTooltip();
            // 从整体隐藏恢复时要重写全部坐标（隐藏期间相机可能已经动过）
            if (lastLabelStyle?.detail === 'off' && nextStyle.detail !== 'off') labels.invalidate();
        }
        lastLabelStyle = nextStyle;

        const islands = frame.islands;
        if (islands !== lastIslands && (islands.length > 0 || labels.count() > 0)) {
            labels.render(islands);
            lastIslands = islands;
        }
        // detail=off 时标题层整层 display:none，不必再算 50+ 个标题的坐标
        const rebased = nextStyle.detail !== 'off' ? labels.position(frame, { gap: nextStyle.gap }) : false;
        if (nextStyle.detail !== 'off' && (rebased || lastAppliedFontSize === 0) && nextStyle.fontSize !== lastAppliedFontSize) {
            islandLayer?.style.setProperty('--canvas-label-size', `${nextStyle.fontSize}px`);
            lastAppliedFontSize = nextStyle.fontSize;
        }

        if (arrangement !== 'wall') minimap?.draw(frame);
        syncStatus(arrangement === 'wall' ? 0 : islands.length);
    };

    /* ------------------------------ 工具栏 / Dock ------------------------------ */

    const syncDock = () => {
        const fallback = isFallback();
        if (dock) dock.hidden = fallback;
        canvas.dataset.arrangement = arrangement;
        canvas.dataset.canvasEngine = fallback ? 'fallback' : 'webgl';
        if (minimapEl) minimapEl.hidden = fallback || arrangement === 'wall';
        // 照片墙与分组视图共用缩放 HUD / 竖向缩放条；降级态仍收起
        if (hud) hud.hidden = fallback;
        if (zoomSliderEl) zoomSliderEl.hidden = fallback;
        const tabs = Array.from(dock?.querySelectorAll<HTMLButtonElement>('[data-arrange]') || []);
        const visibleArrangements = available();
        tabs.forEach((tab) => {
            const value = tab.dataset.arrange as CanvasArrangement;
            const supported = visibleArrangements.includes(value);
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

    const showFallback = () => {
        if (destroyed() || isFallback()) return;
        lifecycle = withRender('fallback');
        labels.clear();
        liveBadges.clear();
        liveVideo.pause();
        lastIslands = null;
        lastCameraVersion = -1;
        lastAppliedFontSize = 0;
        minimap?.reset();
        fallbackGrid.show();
        fallbackGrid.render(photos);
        syncDock();
    };

    /* ------------------------------ 引擎生命周期 ------------------------------ */

    const ensureEngine = (): PhotoCanvasEngine | null => {
        if (destroyed() || isFallback()) return null;
        if (engine) return engine;
        if (!isPhotoCanvasSupported()) {
            showFallback();
            return null;
        }
        try {
            engine = new PhotoCanvasEngine(glCanvas, {
                reducedMotion: reducedMotion(),
                onPhotoClick: (photoId, _screenRect, instanceKey) => {
                    const scope = engine?.groupScopeForInstance(instanceKey) ?? null;
                    if (scope && scope.length > 0) {
                        const scopePhotoIds = scope
                            .map((photoIndex) => photos[photoIndex]?.id)
                            .filter((id): id is string => Boolean(id));
                        if (scopePhotoIds.length > 0) {
                            options.onOpen(photoId, scopePhotoIds);
                            return;
                        }
                    }
                    options.onOpen(photoId);
                },
                onHover: (photoId, instanceKey) => {
                    updateCaption(photoId);
                    liveVideo.hover(photoId, instanceKey);
                },
                onFrame: (frame) => syncFrame(frame),
                onUnavailable: () => {
                    // 上下文恢复失败：等引擎当前调用栈结束后再销毁并切静态降级
                    window.setTimeout(() => {
                        if (destroyed() || !visible()) return;
                        destroyEngine();
                        showFallback();
                    }, 0);
                }
            });
        } catch (error) {
            console.warn('[photo-canvas] WebGL2 初始化失败，改用静态照片网格:', error);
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

    function viewportCenter() {
        const frame = latestFrame;
        return {
            x: frame ? frame.viewport.width / 2 : canvas.clientWidth / 2,
            y: frame ? frame.viewport.height / 2 : canvas.clientHeight / 2
        };
    }

    /**
     * 画布是 fixed inset:0 的全屏壳体，位置只在激活/尺寸变化时变。
     * 每次滚轮都 getBoundingClientRect() 会强制同步一次样式+布局，
     * 把这一帧刚写过的 50+ 个标题样式全部同步算完（实测单次 7~32ms），
     * 所以缓存下来，只在 ResizeObserver / resize / 激活时刷新。
     */
    let canvasBox: { left: number; top: number } | null = null;
    const refreshCanvasBox = () => {
        const box = canvas.getBoundingClientRect();
        canvasBox = { left: box.left, top: box.top };
    };
    const localPoint = (event: MouseEvent | WheelEvent) => {
        if (!canvasBox) refreshCanvasBox();
        const box = canvasBox as { left: number; top: number };
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    };

    /** 滚轮统一为缩放：照片墙与分组视图一致；拖拽平移仍由引擎指针手势负责。 */
    const onWheel = (event: WheelEvent) => {
        if (!visible() || isFallback()) return;
        const target = event.target as Element | null;
        // 浮层控件各自处理滚轮/手势，画布不抢
        if (target?.closest('[data-filter-panel], .canvas-topright, .canvas-right-controls')) return;
        event.preventDefault();
        event.stopPropagation();
        engine?.zoomAt(localPoint(event), Math.exp(-event.deltaY * 0.0015));
    };

    const onKeydown = (event: KeyboardEvent) => {
        if (!running() || isFallback()) return;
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
            engine?.zoomAt(viewportCenter(), 1.2);
        } else if (event.key === '-') {
            engine?.zoomAt(viewportCenter(), 1 / 1.2);
        } else if (event.key === '0') {
            engine?.reset();
            return;
        } else return;
        event.preventDefault();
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
                setArrangement(tab.dataset.arrange as CanvasArrangement);
            },
            { signal }
        );
    }

    canvas.querySelectorAll('[data-canvas-zoom-in]').forEach((node) => {
        node.addEventListener(
            'click',
            () => {
                engine?.zoomAt(viewportCenter(), 1.25);
            },
            { signal }
        );
    });
    canvas.querySelectorAll('[data-canvas-zoom-out]').forEach((node) => {
        node.addEventListener(
            'click',
            () => {
                engine?.zoomAt(viewportCenter(), 1 / 1.25);
            },
            { signal }
        );
    });

    zoomHud.attach(signal);
    zoomSlider.attach(signal);
    minimap?.attach(signal);

    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => {
                  if (!visible()) return;
                  if (resizeFrame) return;
                  resizeFrame = requestAnimationFrame(() => {
                      resizeFrame = 0;
                      if (!visible()) return;
                      refreshLabelBase();
                      refreshCanvasBox();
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
            if (!visible()) return;
            refreshLabelBase();
            refreshCanvasBox();
        },
        { passive: true, signal }
    );

    /* ------------------------------ 对外接口 ------------------------------ */

    const setArrangement = (next: CanvasArrangement) => {
        if (next === arrangement) return;
        if (!available().includes(next)) return;
        arrangement = next;
        liveVideo.pause();
        if (engine) engine.setArrangement(ENGINE_ARRANGEMENT[next]);
        syncDock();
    };

    const setPhotos = (next: PhotoItem[]) => {
        photos = next;
        photoById = new Map(photos.map((photo) => [photo.id, photo]));
        // 照片数据换了，同一张照片的标题 / 日期可能已不同，下次 hover 必须重写
        lastCaptionId = undefined;
        liveBadges.setPhotos(photos);
        liveVideo.setPhotos();
        if (latestFrame) liveBadges.position(latestFrame);
        if (!available().includes(arrangement)) arrangement = 'wall';
        if (isFallback()) {
            fallbackGrid.render(photos);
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
            if (destroyed()) return;
            lifecycle = { kind: 'active', render: currentRender() };
            canvas.hidden = false;
            refreshLabelBase();
            if (activateFrame) cancelAnimationFrame(activateFrame);
            // 等一帧拿到完成布局后的视口尺寸再创建引擎，避免一次无效 resize
            activateFrame = requestAnimationFrame(() => {
                activateFrame = 0;
                if (!visible()) return;
                refreshLabelBase();
                refreshCanvasBox();
                if (!ensureEngine()) return;
                // 灯箱可能在首帧 rAF 之前就已打开（?p= 自动打开），
                // 此时不能无条件 resume，否则会在灯箱背后继续渲染。
                if (lifecycle.kind === 'paused') engine?.pause();
                else engine?.resume();
                syncDock();
            });
        },
        resetCamera: () => {
            if (isFallback()) {
                fallbackGrid.scrollToTop(!reducedMotion());
                return;
            }
            engine?.reset();
        },
        deactivate: () => {
            if (destroyed()) return;
            lifecycle = { kind: 'hidden', render: currentRender() };
            canvas.hidden = true;
            cancelAnimationFrame(activateFrame);
            activateFrame = 0;
            engine?.pause();
            liveVideo.pause();
            updateCaption(null);
        },
        setPhotos,
        setArrangement,
        getArrangement: () => siteArrangement(),
        pause: () => {
            if (lifecycle.kind !== 'active') return;
            lifecycle = { kind: 'paused', render: currentRender() };
            engine?.pause();
            liveVideo.pause();
            updateCaption(null);
        },
        resume: () => {
            if (lifecycle.kind !== 'paused') return;
            lifecycle = { kind: 'active', render: currentRender() };
            engine?.resume();
        },
        destroy: () => {
            if (destroyed()) return;
            lifecycle = { kind: 'destroyed' };
            cancelAnimationFrame(activateFrame);
            activateFrame = 0;
            cancelAnimationFrame(resizeFrame);
            resizeFrame = 0;
            zoomHud.destroy();
            zoomSlider.destroy();
            labels.destroy();
            liveBadges.destroy();
            liveVideo.destroy();
            minimap?.destroy();
            fallbackGrid.destroy();
            resizeObserver?.disconnect();
            abort.abort();
            destroyEngine();
            canvas.remove();
        }
    };
}
