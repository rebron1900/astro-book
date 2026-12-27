/**
 * 运动页面地图控制器（与框架无关）。
 *
 * 职责：
 * - 创建 / 销毁 Mapbox 实例，容器尺寸变化时 resize；
 * - 首次加载轨迹数据（模块级缓存，同页多个实例共享一次请求），解码成 GeoJSON；
 * - 按 scope 过滤 / 聚焦路线，按 hoverId 高亮单条路线；
 * - 跟随站点深浅色主题切换底图样式；
 * - 出错时通过 onStatus 回调把提示交给组件，不影响页面其它部分。
 *
 * 具体实现拆在同目录：
 * - `exercise-map/constants.ts` 常量与图层 id
 * - `exercise-map/types.ts`     公开类型与内部数据结构
 * - `exercise-map/route-data.ts` 轨迹解码 / 包围盒 / 加载
 * - `exercise-map/geometry.ts`  几何与动画数学
 * - `exercise-map/layers.ts`    路线图层样式
 * - `exercise-map/replay.ts`    显式重播状态机（idle/playing/paused/finished）与轨迹插值
 * - `exercise-map/filters.ts`   范围过滤、上下文回退与隐私范围纯函数
 *
 * SSR 安全：模块顶层只声明常量与函数，不访问 window / document；
 * 只有 createExerciseMap() 被调用（Solid 的 onMount）之后才会操作 DOM 与地图。
 */
import type * as MapboxGL from 'mapbox-gl';
import MapboxLanguage from '@mapbox/mapbox-gl-language';
import { loadMapbox } from './mapbox-loader';

import type { ExerciseScope } from '../exercise';
import { scopeKey } from '../exercise';
import { safeMapOp, safeMapOpAsync } from '../utils/map-op';
import { applyMapTerrain } from '../utils/map-terrain';

import {
    INITIAL_CENTER,
    INITIAL_ZOOM,
    LAYER_BASE,
    LAYER_FOCUS,
    LAYER_FOCUS_GLOW,
    LAYER_HALO,
    LAYER_HOVER,
    MAP_STYLES,
    REPLAY_GLOW_LAYER,
    REPLAY_HEAD_LAYER,
    REPLAY_HEAD_SOURCE,
    REPLAY_HIDDEN_LAYERS,
    REPLAY_LAYER,
    REPLAY_OUTRO_MS,
    REPLAY_SOURCE,
    ROTATE_DEG_PER_MS,
    ROTATE_PAUSE_MS,
    ROTATE_RESUME_AFTER_REPLAY_MS,
    ROTATE_STEP_MS,
    ROUTE_LAYERS,
    SOURCE_ID
} from './exercise-map/constants';
import type { MapTheme } from './exercise-map/constants';
import type { ExerciseMapController, ExerciseMapOptions, PendingFit, RouteData } from './exercise-map/types';
import { loadRoutes } from './exercise-map/route-data';
import { easeInOutCubic, lerpAngle, motionDuration, readTheme, replayGradient } from './exercise-map/geometry';
import {
    ReplayMachine,
    buildReplayRouteData,
    pointAtDistance,
    replayCameraTarget,
    replayDurationMs,
    type ReplayRenderFrame,
    type ReplayRouteData
} from './exercise-map/replay';
import {
    baseLayerFilter,
    boundsForRouteIds,
    contextRouteIds,
    focusLayerFilter,
    hoverLayerFilter,
    routeIdsInScope,
    scopeHitsPrivacyCity
} from './exercise-map/filters';
import {
    baseLayerSpecification,
    focusGlowLayerSpecification,
    focusLayerSpecification,
    hoverHaloLayerSpecification,
    hoverLayerSpecification
} from './exercise-map/layers';

export type { ExerciseMapController, ExerciseMapOptions, ExerciseMapStatus } from './exercise-map/types';
export { PRIVACY_CITIES } from './exercise-map/constants';

class ExerciseMapInstance implements ExerciseMapController {
    private readonly options: ExerciseMapOptions;
    private map: MapboxGL.Map | null = null;
    private data: RouteData | null = null;

    private scope: ExerciseScope = { kind: 'all' };
    private scopeSignature = scopeKey({ kind: 'all' });
    private hoverId: string | null = null;

    private theme: MapTheme = 'light';
    private styleReady = false;
    private layersBound = false;
    private didInitialFit = false;
    private destroyed = false;
    private started = false;

    private unavailable = false;
    private statusSignature = '';

    private sizeWasZero = false;
    private pendingFit: PendingFit | null = null;
    private dragging = false;
    private reducedMotion = false;
    /** 地图是否在视口内：离屏时不跑自动旋转 */
    private visible = true;
    private visibilityObserver: IntersectionObserver | null = null;
    /** 吸顶紧凑状态；非 3D 范围在高度过渡结束后会重新取景 */
    private compact = false;
    private compactTimer: ReturnType<typeof setTimeout> | null = null;

    /** 3D 视角只对「单条轨迹」生效：镜头俯仰 + 自动旋转的计时器 */
    private cameraTimer: ReturnType<typeof setTimeout> | null = null;
    private rotateTimer: ReturnType<typeof setTimeout> | null = null;
    private rotateFrame: number | null = null;
    /** 上一次真正改 bearing 的时间戳：旋转按时间节流，不是每帧都动相机 */
    private rotateLast = 0;
    /** 用户操作地图后，自动旋转的恢复计时器 */
    private rotateResumeTimer: ReturnType<typeof setTimeout> | null = null;

    /** 单条轨迹重播显式状态机（RAF / 计时器由 ReplayMachine 统一清理） */
    private readonly replayMachine: ReplayMachine;
    private replayRoute: ReplayRouteData | null = null;
    private replayAvailable = false;
    /** 第一视角镜头：进入前的相机和平滑后的朝向 */
    private replaySavedCamera: { center: [number, number]; zoom: number; bearing: number; pitch: number } | null = null;
    private replayBearing: number | null = null;
    private replayCameraFrameAt = 0;

    /** 当前范围是否命中隐私城市 */
    private privacyEnabled = false;

    private resizeObserver: ResizeObserver | null = null;
    private themeObserver: MutationObserver | null = null;
    private readyTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(options: ExerciseMapOptions) {
        this.options = options;
        this.replayMachine = new ReplayMachine({
            onPrepare: () => this.prepareReplayLayers(),
            onRender: (frame) => this.renderReplayFrame(frame),
            onActiveChange: (active) => this.options.onReplayChange?.(active),
            onPlaybackChange: (playing) => this.options.onReplayPlayback?.(playing),
            onProgress: (progress) => this.options.onReplayProgress?.(progress),
            onSettled: (restoreCamera) => this.settleReplay(restoreCamera)
        });
    }

    /* ------------------------------ 生命周期 ------------------------------ */

    async start(): Promise<void> {
        if (this.started || this.destroyed) return;
        this.started = true;

        if (!this.options.token?.trim()) {
            this.fail();
            return;
        }

        this.reducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        // 触屏设备上关闭单指拖动：手指下滑应该滚页面，而不是把预览地图拖走
        const touchPrimary =
            typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none), (pointer: coarse)').matches;
        // 1.38MB 的 mapbox-gl 到这一步才下载：首屏和换页动画都不再等它
        const gl = await safeMapOpAsync('下载运动地图 Mapbox 库', () => loadMapbox());
        if (this.destroyed) return;
        if (!gl) {
            this.fail();
            return;
        }
        gl.accessToken = this.options.token.trim();
        this.theme = readTheme();
        const createdMap = safeMapOp(
            '创建运动地图 Mapbox 实例',
            () =>
                new gl.Map({
                    container: this.options.container,
                    style: MAP_STYLES[this.theme],
                    center: INITIAL_CENTER,
                    zoom: INITIAL_ZOOM,
                    minZoom: 2,
                    maxZoom: 18,
                    trackResize: false,
                    scrollZoom: true,
                    cooperativeGestures: touchPrimary,
                    locale: { 'TouchPanBlocker.Message': '用两根手指拖动地图' },
                    dragRotate: false,
                    pitchWithRotate: false,
                    bearingSnap: 0,
                    doubleClickZoom: true,
                    attributionControl: false
                }),
            undefined
        );
        if (!createdMap || this.destroyed) {
            if (createdMap) safeMapOp('销毁未就绪运动地图', () => createdMap.remove());
            if (!this.destroyed) this.fail();
            return;
        }
        this.map = createdMap;

        const map = this.map;
        // 中文地名，和 /map/ 页保持一致
        safeMapOp('设置运动地图中文地名', () => map.addControl(new MapboxLanguage({ defaultLanguage: 'zh-Hans' })));
        map.on('style.load', this.handleStyleLoad);
        map.on('error', this.handleMapError);
        map.on('dragstart', this.handleDragStart);
        map.on('dragend', this.handleDragEnd);
        // 自动旋转每帧调用 setBearing，而 setBearing 会调用 map.stop()：
        // 不先停掉旋转的话，用户按下鼠标开始拖动会被下一帧立刻取消。
        map.on('mousedown', this.handleUserInteract);
        map.on('touchstart', this.handleUserInteract);
        map.on('wheel', this.handleUserInteract);

        this.observeSize();
        this.observeTheme();
        this.observeVisibility();

        // 样式一直加载不出来（token 无效、网络不通）时兜底提示，避免一直空白
        this.readyTimer = setTimeout(() => {
            this.readyTimer = null;
            if (!this.styleReady) this.fail();
        }, 12000);

        this.data = (await safeMapOpAsync('加载运动轨迹数据', () => loadRoutes(this.options.routesUrl, this.options.records), null)) ?? null;
        if (!this.data) {
            this.fail();
            return;
        }

        if (this.destroyed) return;
        this.sync();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;

        if (this.readyTimer !== null) {
            clearTimeout(this.readyTimer);
            this.readyTimer = null;
        }
        if (this.cameraTimer !== null) {
            clearTimeout(this.cameraTimer);
            this.cameraTimer = null;
        }
        if (this.compactTimer !== null) {
            clearTimeout(this.compactTimer);
            this.compactTimer = null;
        }
        if (this.rotateResumeTimer !== null) {
            clearTimeout(this.rotateResumeTimer);
            this.rotateResumeTimer = null;
        }
        this.replayMachine.dispose();
        this.replayRoute = null;
        this.replaySavedCamera = null;
        this.replayBearing = null;
        this.stopAutoRotate();
        if (this.resizeObserver) {
            this.resizeObserver.disconnect();
            this.resizeObserver = null;
        }
        if (this.themeObserver) {
            this.themeObserver.disconnect();
            this.themeObserver = null;
        }
        if (this.visibilityObserver) {
            this.visibilityObserver.disconnect();
            this.visibilityObserver = null;
        }

        const map = this.map;
        this.map = null;
        this.data = null;
        this.pendingFit = null;
        if (!map) return;

        // remove() 会一并拆掉 canvas、事件与 WebGL 上下文
        safeMapOp('销毁运动地图实例', () => map.remove());
    }

    /* ------------------------------ 对外方法 ------------------------------ */

    setScope(scope: ExerciseScope): void {
        if (this.destroyed) return;
        const signature = scopeKey(scope);
        if (signature === this.scopeSignature) return;
        // 重播属于上一条记录：先停掉并恢复图层，再切范围
        this.stopReplay();
        if (this.compactTimer !== null) {
            clearTimeout(this.compactTimer);
            this.compactTimer = null;
        }
        this.scopeSignature = signature;
        this.scope = scope;
        this.updateReplayAvailability();
        if (!this.map || !this.data) return;
        this.setPrivacyMode(this.shouldUsePrivacy());
        this.applyFilters();
        if (!this.didInitialFit) return;
        this.focusOnScope(true);
        this.updateStatus();
    }

    setHover(id: string | null): void {
        if (this.destroyed || id === this.hoverId) return;
        this.hoverId = id;
        this.applyFilters();
    }

    setCompact(compact: boolean): void {
        if (this.destroyed || compact === this.compact) return;
        this.compact = compact;
        // 吸顶只改变可见窗口的高度。单条轨迹如果在吸顶时取景、随后又展开，旧机位会一直
        // 按窄窗口的 padding 计算，路线看起来缩在中间很小；高度稳定后统一重新取景。
        if (this.compactTimer !== null) {
            clearTimeout(this.compactTimer);
            this.compactTimer = null;
        }
        const duration = motionDuration(300);
        this.compactTimer = setTimeout(() => {
            this.compactTimer = null;
            if (this.destroyed) return;
            this.focusOnScope(true);
        }, duration + 40);
    }

    /** 重播接口：播放中再次调用等于停止并回到进入前的镜头 */
    replay(): void {
        if (this.replayMachine.isActive) {
            this.stopReplay(true);
            return;
        }
        this.startReplay();
    }

    pauseReplay(): void {
        this.replayMachine.pause();
    }

    resumeReplay(): void {
        this.replayMachine.resume();
    }

    seekReplay(progress: number): void {
        this.replayMachine.seek(progress);
    }

    /**
     * 停止重播并恢复普通图层。
     * restoreCamera = true 时把镜头缓动回进入第一视角前的状态（用户手动停止 / 正常播完）；
     * 切换 scope 时传 false，让 focusOnScope 自己取景。
     */
    stopReplay(restoreCamera = false): void {
        this.replayMachine.stop(restoreCamera);
    }

    /* ------------------------------ 单条轨迹重播 ------------------------------ */

    /** 只在「单条记录 + 有轨迹 + 样式已就绪」时提供重播按钮 */
    private updateReplayAvailability(): void {
        const next = !this.destroyed && !this.unavailable && this.styleReady && this.scope.kind === 'record' && Boolean(this.data?.ids.has(this.scope.id));
        if (next === this.replayAvailable) return;
        this.replayAvailable = next;
        if (!next) this.stopReplay();
        this.options.onReplayAvailable?.(next);
    }

    private setRouteLayersVisibility(visibility: 'visible' | 'none'): void {
        const map = this.map;
        if (!map || this.destroyed) return;
        for (const layer of REPLAY_HIDDEN_LAYERS) {
            safeMapOp('切换重播期间基础图层可见性', () => {
                if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', visibility);
            });
        }
    }

    private startReplay(): void {
        const map = this.map;
        const data = this.data;
        const scope = this.scope;
        if (this.destroyed || this.replayMachine.isActive || !map || !data || !this.styleReady || scope.kind !== 'record') return;

        const feature = data.collection.features.find((item) => item.properties.id === scope.id);
        if (!feature) return;
        const route = buildReplayRouteData(
            feature.geometry.coordinates.map(([lng, lat]) => [lng, lat] as [number, number]),
            feature.properties.color
        );
        if (!route) return;

        this.stopAutoRotate();
        if (this.rotateResumeTimer !== null) {
            clearTimeout(this.rotateResumeTimer);
            this.rotateResumeTimer = null;
        }

        // 保存进入前的全局视角；减少动态效果时不做镜头运动，只把路线完整显示一下
        const center = map.getCenter();
        this.replaySavedCamera = !this.reducedMotion
            ? { center: [center.lng, center.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
            : null;
        this.replayBearing = null;
        this.replayRoute = route;

        const duration = replayDurationMs(route.total, !this.reducedMotion);
        if (!this.replayMachine.start(duration)) {
            this.replayRoute = null;
            this.replaySavedCamera = null;
        }
    }

    private prepareReplayLayers(): boolean {
        const map = this.map;
        const route = this.replayRoute;
        if (!map || !route || this.destroyed) return false;

        const ok = safeMapOp(
            '挂载轨迹重播图层',
            () => {
                this.setRouteLayersVisibility('none');
                map.addSource(REPLAY_SOURCE, {
                    type: 'geojson',
                    lineMetrics: true,
                    data: { type: 'Feature', properties: { color: route.color }, geometry: { type: 'LineString', coordinates: route.coordinates } }
                });
                map.addSource(REPLAY_HEAD_SOURCE, {
                    type: 'geojson',
                    data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: route.coordinates[0] } }
                });
                const gradient = replayGradient(route.color, 0.0004);
                map.addLayer({
                    id: REPLAY_GLOW_LAYER,
                    type: 'line',
                    source: REPLAY_SOURCE,
                    layout: { 'line-join': 'round', 'line-cap': 'round' },
                    paint: {
                        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 6.5, 8, 7, 15, 8],
                        'line-opacity': 0.22,
                        'line-blur': 1.5,
                        'line-gradient': gradient
                    }
                } as MapboxGL.LineLayerSpecification);
                map.addLayer({
                    id: REPLAY_LAYER,
                    type: 'line',
                    source: REPLAY_SOURCE,
                    layout: { 'line-join': 'round', 'line-cap': 'round' },
                    paint: {
                        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 2.8, 8, 3.2, 15, 3.6],
                        'line-opacity': 0.96,
                        'line-gradient': gradient
                    }
                } as MapboxGL.LineLayerSpecification);
                map.addLayer({
                    id: REPLAY_HEAD_LAYER,
                    type: 'circle',
                    source: REPLAY_HEAD_SOURCE,
                    paint: {
                        'circle-radius': 4.4,
                        'circle-color': '#ffffff',
                        'circle-stroke-width': 2.4,
                        'circle-stroke-color': route.color,
                        'circle-pitch-alignment': 'map',
                        'circle-pitch-scale': 'map'
                    }
                } as MapboxGL.CircleLayerSpecification);
                return true;
            },
            false
        );
        if (!ok) {
            this.removeReplayLayers();
            this.setRouteLayersVisibility('visible');
        }
        return ok === true;
    }

    private renderReplayFrame(frame: ReplayRenderFrame): void {
        if (this.destroyed || !this.replayRoute) return;
        this.setReplayProgress(frame.progress);
        if (frame.resetBearing) this.replayBearing = null;
        const dt = frame.resetBearing ? 0 : Math.max(0, frame.now - this.replayCameraFrameAt);
        this.replayCameraFrameAt = frame.now;
        this.applyReplayCamera(frame.progress, frame.intro, dt);
    }

    /** 把保存的全局 3D 镜头和当前第一视角按缓动混合 */
    private applyReplayCamera(progress: number, introFraction: number, dtMs: number): void {
        const map = this.map;
        const saved = this.replaySavedCamera;
        const route = this.replayRoute;
        if (!map || !saved || !route) return;
        const target = replayCameraTarget(route, progress, this.replayBearing, dtMs);
        if (!target) return;
        this.replayBearing = target.bearing;
        const amount = easeInOutCubic(Math.min(1, Math.max(0, introFraction)));
        const center: [number, number] = [
            saved.center[0] + (target.center[0] - saved.center[0]) * amount,
            saved.center[1] + (target.center[1] - saved.center[1]) * amount
        ];
        const bearing = lerpAngle(saved.bearing, target.bearing, amount);
        safeMapOp('更新重播第一视角镜头', () =>
            map.jumpTo({
                center,
                zoom: saved.zoom + (target.zoom - saved.zoom) * amount,
                bearing,
                pitch: saved.pitch + (target.pitch - saved.pitch) * amount
            })
        );
    }

    private removeReplayLayers(): void {
        const map = this.map;
        if (!map) return;
        for (const layer of [REPLAY_HEAD_LAYER, REPLAY_GLOW_LAYER, REPLAY_LAYER]) {
            safeMapOp('移除重播图层', () => {
                if (map.getLayer(layer)) map.removeLayer(layer);
            });
        }
        for (const source of [REPLAY_HEAD_SOURCE, REPLAY_SOURCE]) {
            safeMapOp('移除重播数据源', () => {
                if (map.getSource(source)) map.removeSource(source);
            });
        }
    }

    private settleReplay(restoreCamera: boolean): void {
        const map = this.map;
        const savedCamera = restoreCamera ? this.replaySavedCamera : null;
        this.replayRoute = null;
        this.replaySavedCamera = null;
        this.replayBearing = null;

        if (map && !this.destroyed) {
            this.removeReplayLayers();
            this.setRouteLayersVisibility('visible');
        }
        if (this.destroyed) return;

        if (savedCamera && map) {
            // 画完先让完整轨迹显示一瞬，再把镜头缓缓拉回原来的全局视角
            const duration = motionDuration(REPLAY_OUTRO_MS);
            safeMapOp('恢复重播前全局镜头', () =>
                map.easeTo({ center: savedCamera.center, zoom: savedCamera.zoom, bearing: savedCamera.bearing, pitch: savedCamera.pitch, duration })
            );
            if (this.scope.kind === 'record') this.startAutoRotate(duration + 320);
            return;
        }
        if (this.scope.kind === 'record') this.startAutoRotate(ROTATE_RESUME_AFTER_REPLAY_MS);
    }

    private setReplayProgress(progress: number): void {
        const map = this.map;
        const route = this.replayRoute;
        if (!map || !route || this.destroyed) return;
        const value = Math.min(1, Math.max(0.0004, progress));
        const gradient = replayGradient(route.color, value);
        for (const layer of [REPLAY_GLOW_LAYER, REPLAY_LAYER]) {
            safeMapOp('更新重播绘制进度', () => {
                if (map.getLayer(layer)) map.setPaintProperty(layer, 'line-gradient', gradient);
            });
        }
        const point = pointAtDistance(route.coordinates, route.cumulative, route.total, route.total * value);
        const head = map.getSource(REPLAY_HEAD_SOURCE) as unknown as { setData?: (data: GeoJSON.GeoJSON) => void } | undefined;
        if (point && head?.setData) {
            const setData = head.setData.bind(head);
            safeMapOp('更新重播线头位置', () => setData({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } }));
        }
    }

    /* ------------------------------ 同步逻辑 ------------------------------ */

    /** 样式 / 数据任一就绪后调用：幂等，负责补图层、补过滤、补首次视野 */
    private sync(): void {
        if (this.destroyed || !this.map || !this.data) return;
        safeMapOp('同步运动地图图层与范围', () => {
            this.setPrivacyMode(this.shouldUsePrivacy());
            this.ensureLayers();
            this.applyFilters();
            if (this.styleReady && !this.didInitialFit) {
                this.didInitialFit = true;
                this.focusOnScope(false);
            }
            this.updateStatus();
            this.updateReplayAvailability();
        });
    }

    private ensureLayers(): void {
        const map = this.map;
        const data = this.data;
        if (!map || !data || this.destroyed || !this.styleReady) return;

        safeMapOp('补齐运动路线图层', () => {
            if (!map.getSource(SOURCE_ID)) {
                map.addSource(SOURCE_ID, { type: 'geojson', data: data.collection });
            }
            let added = false;
            if (!map.getLayer(LAYER_BASE)) {
                map.addLayer(baseLayerSpecification());
                added = true;
            }
            if (!map.getLayer(LAYER_FOCUS_GLOW)) {
                map.addLayer(focusGlowLayerSpecification());
                added = true;
            }
            if (!map.getLayer(LAYER_FOCUS)) {
                map.addLayer(focusLayerSpecification());
                added = true;
            }
            if (!map.getLayer(LAYER_HALO)) {
                map.addLayer(hoverHaloLayerSpecification());
                added = true;
            }
            if (!map.getLayer(LAYER_HOVER)) {
                map.addLayer(hoverLayerSpecification());
                added = true;
            }
            if (added || !this.layersBound) this.bindLayerEvents();
        });
    }

    private applyFilters(): void {
        const map = this.map;
        if (!map || this.destroyed || !this.styleReady) return;

        const ids = routeIdsInScope(this.scope, this.options.records, this.data);
        const focusFilter = focusLayerFilter(ids);
        const hoverFilter = hoverLayerFilter(this.hoverId);

        this.setLayerFilter(LAYER_BASE, baseLayerFilter(this.scope, this.options.records));
        this.setLayerFilter(LAYER_FOCUS_GLOW, focusFilter);
        this.setLayerFilter(LAYER_FOCUS, focusFilter);
        this.setLayerFilter(LAYER_HALO, hoverFilter);
        this.setLayerFilter(LAYER_HOVER, hoverFilter);
    }

    private setLayerFilter(layer: string, filter: MapboxGL.FilterSpecification | null): void {
        const map = this.map;
        if (!map || this.destroyed) return;
        safeMapOp('设置运动路线过滤条件', () => {
            if (map.getLayer(layer)) map.setFilter(layer, filter);
        });
    }

    /** base 层：all / 年月周日显示全部路线做淡淡的底图，单条记录时只显示同月路线作上下文 */
    /* ------------------------------ 3D 视角 ------------------------------ */

    /** 没有可对焦的轨迹时，回到正俯视并停止旋转 */
    private resetCamera(animate: boolean): void {
        this.stopAutoRotate();
        if (this.styleReady && this.map) {
            const map = this.map;
            safeMapOp('关闭运动地图地形', () => map.setTerrain(null as unknown as undefined));
        }
        if (this.map) {
            const map = this.map;
            safeMapOp('复位运动地图俯仰', () => map.easeTo({ pitch: 0, bearing: 0, duration: motionDuration(animate ? 500 : 0) }));
        }
    }

    private startAutoRotate(delay: number): void {
        this.stopAutoRotate();
        if (this.rotateResumeTimer !== null) {
            clearTimeout(this.rotateResumeTimer);
            this.rotateResumeTimer = null;
        }
        if (this.destroyed || this.reducedMotion || !this.visible || typeof requestAnimationFrame === 'undefined' || this.replayMachine.isActive) return;
        this.rotateTimer = setTimeout(() => {
            this.rotateTimer = null;
            this.rotateLast = 0;
            const step = (now: number) => {
                this.rotateFrame = null;
                const map = this.map;
                if (this.destroyed || !map) return;
                // 每帧 setBearing = 每帧整图重绘；按时间节流，角度按经过时间补偿
                if (this.rotateLast === 0) this.rotateLast = now;
                const elapsed = now - this.rotateLast;
                if (this.visible && this.scope.kind === 'record' && !this.dragging && elapsed >= ROTATE_STEP_MS) {
                    this.rotateLast = now;
                    safeMapOp('单条轨迹自动旋转', () => map.setBearing((map.getBearing() + ROTATE_DEG_PER_MS * elapsed) % 360));
                }
                this.rotateFrame = requestAnimationFrame(step);
            };
            this.rotateFrame = requestAnimationFrame(step);
        }, delay);
    }

    private stopAutoRotate(): void {
        if (this.rotateTimer !== null) {
            clearTimeout(this.rotateTimer);
            this.rotateTimer = null;
        }
        if (this.rotateFrame !== null) {
            cancelAnimationFrame(this.rotateFrame);
            this.rotateFrame = null;
        }
    }

    /**
     * 用户一开始操作地图，就先停掉自动旋转，过几秒再恢复。
     * 自动旋转是每帧 setBearing 实现的，而 setBearing 内部会 map.stop()，
     * 如果不停，用户刚按下的拖动会被下一帧取消（表现为地图完全拖不动）。
     */
    private pauseAutoRotate(delay: number): void {
        this.stopAutoRotate();
        if (this.destroyed || this.replayMachine.isActive || this.scope.kind !== 'record') return;
        if (this.rotateResumeTimer !== null) clearTimeout(this.rotateResumeTimer);
        this.rotateResumeTimer = setTimeout(() => {
            this.rotateResumeTimer = null;
            if (!this.destroyed && !this.replayMachine.isActive && this.scope.kind === 'record') this.startAutoRotate(0);
        }, delay);
    }

    private handleUserInteract = (): void => {
        if (this.destroyed) return;
        this.pauseAutoRotate(ROTATE_PAUSE_MS);
    };

    /* ------------------------------ 隐私 / 地形 ------------------------------ */

    /** 当前范围里的记录是否来自需要隐私过滤的城市（按轨迹范围判断；intervals.icu 不提供城市名） */
    private shouldUsePrivacy(): boolean {
        return scopeHitsPrivacyCity(this.scope, this.options.records, this.data?.bounds);
    }

    private setPrivacyMode(enabled: boolean): void {
        if (enabled === this.privacyEnabled) return;
        this.privacyEnabled = enabled;
        this.applyPrivacyLayers();
    }

    /** 隐私模式下隐藏文字标签、道路、门牌、POI 与建筑，只保留地形/水系和轨迹 */
    private applyPrivacyLayers(): void {
        const map = this.map;
        if (!map || this.destroyed || !this.styleReady) return;
        const layers = map.getStyle()?.layers ?? [];
        for (const layer of layers) {
            if (layer.id.startsWith('ex-')) continue;
            const hidden =
                this.privacyEnabled &&
                (layer.type === 'symbol' || layer.type === 'fill-extrusion' || /road|street|bridge|tunnel|building|housenum|poi/i.test(layer.id));
            safeMapOp('应用隐私图层可见性', () => map.setLayoutProperty(layer.id, 'visibility', hidden ? 'none' : 'visible'));
        }
    }

    /** 单条轨迹时开启 3D 地形，其余范围恢复平面 */
    private applyTerrain(): void {
        const map = this.map;
        if (!map || this.destroyed || !this.styleReady) return;
        applyMapTerrain(map, this.scope.kind === 'record', '运动地图地形切换');
    }

    /** 把视野对到 scope 内的轨迹上；没有轨迹时退回到「该月 / 该年」的轨迹，再没有就保持原视野 */
    private focusOnScope(animate: boolean): void {
        const data = this.data;
        if (!data) return;

        const ids = routeIdsInScope(this.scope, this.options.records, this.data);
        const target = ids.length ? ids : contextRouteIds(this.scope, this.options.records, this.data);
        if (!target.length) {
            this.resetCamera(animate);
            return;
        }

        const maxZoom = ids.length > 0 ? (this.scope.kind === 'record' ? 17 : 15) : 13;
        const duration = motionDuration(animate ? 700 : 0);

        if (!this.hasSize()) {
            this.pendingFit = { ids: target, duration, maxZoom };
            return;
        }
        // 旋转是靠每帧 setBearing 实现的，而 setBearing 会取消进行中的相机动画（fitBounds 就白做了），
        // 所以每次重新取景前先停旋转，等镜头落位后再继续。
        this.stopAutoRotate();
        this.applyTerrain();
        this.fitTo(target, duration, maxZoom);
        if (this.scope.kind === 'record') this.startAutoRotate(duration + 180);
    }

    private fitTo(ids: string[], duration: number, maxZoom: number): void {
        const map = this.map;
        const data = this.data;
        if (!map || !data) return;

        const bounds = boundsForRouteIds(ids, data.bounds);
        if (!bounds) return;

        // 单条轨迹用 3D 俯仰视角，fitBounds 时就把 pitch 算进去，避免先平视 fit 再抬角度把路线挤出画面
        const pitched = this.scope.kind === 'record';
        // 单条轨迹的 padding 收一点：3D 俯仰本身会吃掉可用高度，留太多会让路线显得很小
        const base = pitched ? { top: 36, bottom: 44, left: 36, right: 36 } : { top: 18, bottom: 28, left: 18, right: 18 };
        // 吸顶时地图容器保持完整高度、外面只做居中裁切：把裁掉的上下部分补进 padding，
        // 这样路线仍然完整落在可见区域里，而不是贴着被裁掉的边缘。
        const fullHeight = this.options.container.clientHeight;
        const visibleHeight = this.options.viewport?.clientHeight ?? fullHeight;
        const crop = visibleHeight > 0 && visibleHeight < fullHeight ? Math.round((fullHeight - visibleHeight) / 2) : 0;
        const padding = { top: base.top + crop, bottom: base.bottom + crop, left: base.left, right: base.right };
        // 重新取景时保留当前朝向：单条轨迹会自动旋转，每次都回正北会让镜头突然拧一下
        const bearing = pitched ? map.getBearing() || 0 : 0;
        // 底部多留一点：Mapbox logo / attribution / 提示条都在下沿，避免压住路线
        safeMapOp('运动轨迹视野取景', () => map.fitBounds(bounds, { padding, duration, maxZoom, pitch: pitched ? 50 : 0, bearing }));
    }

    /* ------------------------------ 状态提示 ------------------------------ */

    private updateStatus(): void {
        if (this.destroyed || this.unavailable || !this.data) return;

        let message: string | null = null;
        if (this.data.ids.size === 0 || routeIdsInScope(this.scope, this.options.records, this.data).length === 0) {
            message = this.scope.kind === 'record' ? '该记录没有轨迹' : '这段时间没有轨迹';
        }
        this.emit(message);
    }

    private emit(message: string | null): void {
        const signature = `${this.unavailable ? 'unavailable' : 'ready'}:${message ?? ''}`;
        if (signature === this.statusSignature) return;
        this.statusSignature = signature;
        this.options.onStatus({ message, unavailable: this.unavailable });
    }

    private fail(): void {
        if (this.destroyed) return;
        this.unavailable = true;
        this.emit('地图暂时不可用');
    }

    /* ------------------------------ 主题 / 尺寸 ------------------------------ */

    private observeTheme(): void {
        if (typeof MutationObserver === 'undefined') return;
        this.themeObserver = new MutationObserver(() => this.applyTheme());
        this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }

    private applyTheme(): void {
        if (this.destroyed) return;
        const next = readTheme();
        if (next === this.theme) return;
        this.theme = next;

        const map = this.map;
        if (!map) return;

        // setStyle 会清掉所有 source / layer，style.load 之后由 sync() 重新加回来
        this.styleReady = false;
        this.layersBound = false;
        safeMapOp('切换运动地图底图样式', () => map.setStyle(MAP_STYLES[next]));
    }

    private observeVisibility(): void {
        const container = this.options.container;
        if (!container || typeof IntersectionObserver === 'undefined') return;
        this.visibilityObserver = new IntersectionObserver(
            ([entry]) => {
                const next = entry?.isIntersecting ?? true;
                if (next === this.visible) return;
                this.visible = next;
                if (!next) {
                    this.stopAutoRotate();
                } else if (this.scope.kind === 'record') {
                    this.startAutoRotate(600);
                }
            },
            { threshold: 0 }
        );
        this.visibilityObserver.observe(container);
    }

    private observeSize(): void {
        if (typeof ResizeObserver === 'undefined') return;
        this.resizeObserver = new ResizeObserver(() => this.handleResize());
        this.resizeObserver.observe(this.options.container);
    }

    private handleResize = (): void => {
        if (this.destroyed || !this.map) return;
        if (!this.hasSize()) {
            // 移动端 / 桌面端各挂一个实例，隐藏的那个宽度为 0，等可见后再处理
            this.sizeWasZero = true;
            return;
        }
        const map = this.map;
        safeMapOp('调整运动地图尺寸', () => map.resize());
        if (!this.sizeWasZero) return;
        this.sizeWasZero = false;
        const pending = this.pendingFit;
        if (!pending) return;
        this.pendingFit = null;
        this.stopAutoRotate();
        this.fitTo(pending.ids, pending.duration, pending.maxZoom);
        if (this.scope.kind === 'record') this.startAutoRotate(pending.duration + 180);
    };

    private hasSize(): boolean {
        const container = this.options.container;
        return container.clientWidth > 2 && container.clientHeight > 2;
    }

    /* ------------------------------ 交互 ------------------------------ */

    private bindLayerEvents(): void {
        const map = this.map;
        if (!map) return;
        for (const layer of ROUTE_LAYERS) {
            if (!map.getLayer(layer)) continue;
            map.off('click', layer, this.handleLayerClick);
            map.off('mouseenter', layer, this.handleLayerEnter);
            map.off('mouseleave', layer, this.handleLayerLeave);
            map.on('click', layer, this.handleLayerClick);
            map.on('mouseenter', layer, this.handleLayerEnter);
            map.on('mouseleave', layer, this.handleLayerLeave);
        }
        this.layersBound = true;
    }

    private handleLayerClick = (event: MapboxGL.MapLayerMouseEvent): void => {
        if (this.destroyed) return;
        const id = event.features?.[0]?.properties?.id;
        if (id === undefined || id === null) return;
        this.options.onSelectRoute(String(id));
    };

    private handleLayerEnter = (): void => {
        if (this.destroyed || !this.map) return;
        if (this.dragging) return;
        this.map.getCanvas().style.cursor = 'pointer';
    };

    private handleLayerLeave = (): void => {
        if (this.destroyed || !this.map) return;
        this.map.getCanvas().style.cursor = '';
    };

    private handleDragStart = (): void => {
        this.dragging = true;
    };

    private handleDragEnd = (): void => {
        this.dragging = false;
    };

    private handleStyleLoad = (): void => {
        if (this.destroyed || !this.map) return;
        this.styleReady = true;
        this.layersBound = false;
        // 浅色/深色底图自带的大气雾在俯仰视角下会在画面底部糊出一层白雾，关掉后 3D 视角才干净
        const map = this.map;
        safeMapOp('关闭运动地图大气雾', () => map.setFog(null as unknown as undefined));
        if (this.readyTimer !== null) {
            clearTimeout(this.readyTimer);
            this.readyTimer = null;
        }
        // 之前因为「样式迟迟没加载」而提示不可用的，现在样式好了就恢复正常
        if (this.unavailable && this.data) this.unavailable = false;
        // 换主题会重建 source / layer：重播中的自定义图层一并清掉，并回到进入前的镜头
        if (this.replayMachine.isActive) this.stopReplay(true);
        this.sync();
        this.applyPrivacyLayers();
        this.applyTerrain();
    };

    private handleMapError = (): void => {
        // 初次样式加载失败（token 无效 / 网络不通）才提示为不可用；之后的瓦片错误不打扰用户
        if (this.destroyed || this.styleReady) return;
        this.fail();
    };
}

export function createExerciseMap(options: ExerciseMapOptions): ExerciseMapController {
    return new ExerciseMapInstance(options);
}
