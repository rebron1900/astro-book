/**
 * 相册地图视图：把公开照片里带 GPS 的照片标在地图上，按当前缩放做聚合。
 *
 * 为什么不用 mapbox-gl：它依赖 WebGL，内置浏览器 / 无 GPU 的预览环境会直接
 * “Failed to initialize WebGL”；而地图只是看照片位置，不需要矢量渲染。
 * 这里用 OpenStreetMap 官方栅格瓦片 + 自己的一层轻量平移缩放（DOM，无 WebGL、
 * 无 Mapbox token），本地 4808 预览与线上 1900.live 行为一致。
 *
 * 设计约束（见 scripts/check-public-data.mjs）：
 * - 只读取公开清单里已经存在的 photo.gps，不从城市名反推坐标；
 * - 无 GPS 时仍然渲染底图，并给出空态说明，不伪造标点；
 * - 标记点只来自 publicPhotos，不会读取任何非公开字段。
 *
 * supercluster 按需动态加载，首屏不增加体积。
 */
import type { PhotoItem } from '../../api/stores/photos';

export interface PhotoMapOptions {
    onOpen: (photoId: string) => void;
}

export interface PhotoMapController {
    activate: () => void;
    deactivate: () => void;
    setPhotos: (list: PhotoItem[]) => void;
    destroy: () => void;
}

interface MapFeature {
    type: 'Feature';
    properties: {
        cluster?: boolean;
        cluster_id?: number;
        point_count?: number;
        photoId?: string;
    };
    geometry: { type: 'Point'; coordinates: [number, number] };
}

interface ClusterIndex {
    load(points: unknown[]): void;
    getClusters(bbox: number[], zoom: number): MapFeature[];
}

type GeoPhoto = { photo: PhotoItem; lng: number; lat: number };

const TILE = 256;
const MAX_LAT = 85.05112878;
const MIN_ZOOM = 2;
const MAX_ZOOM = 17;
const CLUSTER_AT = 17;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const isDarkTheme = () => {
    try {
        const stored = window.localStorage.getItem('themetype');
        if (stored === 'dark' || stored === 'light') return stored === 'dark';
    } catch {
        // localStorage 不可用时按系统偏好
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
};

/** Web Mercator：经纬度 → 该缩放层级下的世界像素坐标。 */
function project(lat: number, lng: number, zoom: number) {
    const size = TILE * 2 ** zoom;
    const sin = Math.sin((clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180);
    return {
        x: ((lng + 180) / 360) * size,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size
    };
}

function unproject(x: number, y: number, zoom: number) {
    const size = TILE * 2 ** zoom;
    const n = Math.PI - (2 * Math.PI * y) / size;
    return {
        lng: (x / size) * 360 - 180,
        lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
    };
}

/** 自动取景的纯几何：初始 zoom 必须是 MIN_ZOOM，避免跨度大/容器为 0 时锁死在最大层级。 */
export function fitCameraToPoints(
    points: Array<{ lat: number; lng: number }>,
    width: number,
    height: number
): { lat: number; lng: number; zoom: number } | null {
    if (points.length === 0) return null;
    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    for (const point of points) {
        minLat = Math.min(minLat, point.lat);
        maxLat = Math.max(maxLat, point.lat);
        minLng = Math.min(minLng, point.lng);
        maxLng = Math.max(maxLng, point.lng);
    }
    let zoom = MIN_ZOOM;
    for (let candidate = MAX_ZOOM; candidate >= MIN_ZOOM; candidate -= 1) {
        const a = project(maxLat, minLng, candidate);
        const b = project(minLat, maxLng, candidate);
        const spanX = Math.abs(b.x - a.x);
        const spanY = Math.abs(b.y - a.y);
        if (spanX <= width - 160 && spanY <= height - 160) {
            zoom = candidate;
            break;
        }
    }
    return {
        lat: (minLat + maxLat) / 2,
        lng: (minLng + maxLng) / 2,
        zoom: clamp(zoom, MIN_ZOOM, 10)
    };
}

export function createPhotoMapController(root: HTMLElement, options: PhotoMapOptions): PhotoMapController {
    const container = root.querySelector<HTMLElement>('[data-photo-map]');
    const emptyNode = root.querySelector<HTMLElement>('[data-photo-map-empty]');
    const failNode = root.querySelector<HTMLElement>('[data-photo-map-fail]');
    const countNode = root.querySelector<HTMLElement>('[data-photo-map-count]');

    let photos: PhotoItem[] = [];
    let points: GeoPhoto[] = [];
    let photoById = new Map<string, PhotoItem>();
    let index: ClusterIndex | null = null;
    let active = false;
    let fitted = false;
    /** 进入过地图视图、容器有尺寸后才导入 supercluster 并请求瓦片 */
    let initialised = false;
    let destroyed = false;

    const stage = document.createElement('div');
    stage.className = 'photo-map-stage';
    const tileLayer = document.createElement('div');
    tileLayer.className = 'photo-map-tiles';
    const markerLayer = document.createElement('div');
    markerLayer.className = 'photo-map-markers';
    stage.append(tileLayer, markerLayer);

    const zoomBox = document.createElement('div');
    zoomBox.className = 'photo-map-zoom';
    const zoomIn = document.createElement('button');
    zoomIn.type = 'button';
    zoomIn.className = 'photo-map-zoom-btn';
    zoomIn.textContent = '+';
    zoomIn.setAttribute('aria-label', '放大地图');
    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.className = 'photo-map-zoom-btn';
    zoomOut.textContent = '−';
    zoomOut.setAttribute('aria-label', '缩小地图');
    zoomBox.append(zoomIn, zoomOut);

    const attribution = document.createElement('a');
    attribution.className = 'photo-map-attribution';
    attribution.href = 'https://www.openstreetmap.org/copyright';
    attribution.target = '_blank';
    attribution.rel = 'noreferrer';
    attribution.textContent = '© OpenStreetMap contributors';

    container?.append(stage, zoomBox, attribution);

    const dark = isDarkTheme();
    if (dark) stage.classList.add('is-dark');
    const tileUrl = (x: number, y: number, z: number) =>
        `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

    let camera = { lat: 35.6, lng: 104.2, zoom: 3 };
    let center = project(camera.lat, camera.lng, camera.zoom);
    let tiles = new Map<string, HTMLImageElement>();

    const applyTransform = () => {
        const { width, height } = size();
        // 拖拽时只改世界层 transform，不再重建瓦片/标点
        const transform = `translate3d(${width / 2 - center.x}px, ${height / 2 - center.y}px, 0)`;
        tileLayer.style.transform = transform;
        markerLayer.style.transform = transform;
    };

    /** 当前视口内的瓦片全部失败才提示底图不可用，单张 404 不弹错误。 */
    const evaluateTileFailure = () => {
        const list = [...tiles.values()];
        const failed = list.length > 0 && list.every((img) => img.dataset.tileState === 'fail');
        if (failNode) failNode.hidden = !failed;
        if (failed && emptyNode) emptyNode.hidden = true;
    };

    const markTile = (img: HTMLImageElement, state: 'ok' | 'fail') => {
        img.dataset.tileState = state;
        if (state === 'ok' && failNode) failNode.hidden = true;
        evaluateTileFailure();
    };

    const syncMeta = () => {
        if (countNode) countNode.textContent = points.length > 0 ? `${points.length} 个地点` : '暂无地点';
        if (emptyNode) emptyNode.hidden = points.length > 0;
    };

    const size = () => ({
        width: Math.max(1, container?.clientWidth || stage.clientWidth || 1),
        height: Math.max(1, container?.clientHeight || stage.clientHeight || 1)
    });

    const clampCenter = () => {
        const worldSize = TILE * 2 ** camera.zoom;
        center.x = clamp(center.x, 0, worldSize);
        center.y = clamp(center.y, 0, worldSize);
        const geo = unproject(center.x, center.y, camera.zoom);
        camera.lng = geo.lng;
        camera.lat = clamp(geo.lat, -MAX_LAT, MAX_LAT);
    };

    const renderMarkers = () => {
        markerLayer.replaceChildren();
        if (!index || points.length === 0) return;
        const { width, height } = size();
        const topLeft = unproject(center.x - width / 2, center.y - height / 2, camera.zoom);
        const bottomRight = unproject(center.x + width / 2, center.y + height / 2, camera.zoom);
        const zoom = clamp(Math.floor(camera.zoom), 0, CLUSTER_AT);
        const features = index.getClusters(
            [topLeft.lng, bottomRight.lat, bottomRight.lng, topLeft.lat],
            zoom
        );
        for (const feature of features) {
            const [lng, lat] = feature.geometry.coordinates;
            const world = project(lat, lng, camera.zoom);
            const element = document.createElement('button');
            element.type = 'button';
            element.style.left = `${world.x.toFixed(1)}px`;
            element.style.top = `${world.y.toFixed(1)}px`;
            if (feature.properties.cluster) {
                const count = feature.properties.point_count ?? 0;
                element.className = 'photo-map-cluster';
                element.textContent = String(count);
                element.title = `${count} 张照片，点击放大`;
                element.setAttribute('aria-label', `包含 ${count} 张照片的聚合点`);
                element.addEventListener('click', (event) => {
                    event.stopPropagation();
                    zoomTo(camera.zoom + 2, world.x - center.x, world.y - center.y, true);
                });
            } else {
                const photoId = feature.properties.photoId || '';
                const photo = photoById.get(photoId);
                if (!photo) continue;
                const label = [photo.title, photo.city].filter(Boolean).join(' · ') || '查看照片';
                element.className = 'photo-map-pin';
                element.title = label;
                element.setAttribute('aria-label', label);
                const img = document.createElement('img');
                img.src = photo.thumbUrl;
                img.alt = '';
                img.loading = 'lazy';
                img.decoding = 'async';
                element.append(img);
                element.addEventListener('click', (event) => {
                    event.stopPropagation();
                    options.onOpen(photo.id);
                });
            }
            markerLayer.append(element);
        }
    };

    const renderTiles = () => {
        const { width, height } = size();
        const tileCount = 2 ** camera.zoom;
        const left = center.x - width / 2;
        const top = center.y - height / 2;
        const firstX = Math.floor(left / TILE) - 1;
        const lastX = Math.floor((left + width) / TILE) + 1;
        const firstY = Math.floor(top / TILE) - 1;
        const lastY = Math.floor((top + height) / TILE) + 1;
        const keep = new Set<string>();
        for (let x = firstX; x <= lastX; x += 1) {
            for (let y = firstY; y <= lastY; y += 1) {
                if (x < 0 || y < 0 || x >= tileCount || y >= tileCount) continue;
                const key = `${camera.zoom}/${x}/${y}`;
                keep.add(key);
                let img = tiles.get(key);
                if (!img) {
                    img = document.createElement('img');
                    img.className = 'photo-map-tile';
                    img.alt = '';
                    img.draggable = false;
                    img.loading = 'lazy';
                    img.decoding = 'async';
                    img.addEventListener('load', () => markTile(img as HTMLImageElement, 'ok'));
                    img.addEventListener('error', () => markTile(img as HTMLImageElement, 'fail'));
                    img.src = tileUrl(x, y, camera.zoom);
                    tiles.set(key, img);
                    tileLayer.append(img);
                }
                img.style.left = `${x * TILE}px`;
                img.style.top = `${y * TILE}px`;
            }
        }
        for (const [key, img] of [...tiles]) {
            if (keep.has(key)) continue;
            img.remove();
            tiles.delete(key);
        }
        // 世界层整体平移：瓦片和标点共用一套坐标，拖拽时只改 transform
        applyTransform();
        attribution.style.opacity = '1';
    };

    const render = () => {
        clampCenter();
        renderTiles();
        renderMarkers();
    };

    const zoomTo = (nextZoom: number, anchorX: number, anchorY: number, animate = false) => {
        const zoom = clamp(Math.round(nextZoom), MIN_ZOOM, MAX_ZOOM);
        if (zoom === camera.zoom) return;
        const before = unproject(center.x + anchorX, center.y + anchorY, camera.zoom);
        camera.zoom = zoom;
        const after = project(before.lat, before.lng, zoom);
        center = { x: after.x - anchorX, y: after.y - anchorY };
        for (const [key, img] of [...tiles]) {
            img.remove();
            tiles.delete(key);
        }
        if (failNode) failNode.hidden = true;
        render();
        if (animate) {
            stage.animate(
                [{ opacity: 0.72 }, { opacity: 1 }],
                { duration: 220, easing: 'ease-out' }
            );
        }
    };

    const fitToPoints = () => {
        if (points.length === 0) return;
        const { width, height } = size();
        const fitted = fitCameraToPoints(points, width, height);
        if (!fitted) return;
        camera = fitted;
        center = project(camera.lat, camera.lng, camera.zoom);
    };

    const updateIndex = () => {
        points = photos
            .filter((photo) => photo.gps && Number.isFinite(photo.gps.lat) && Number.isFinite(photo.gps.lng))
            .map((photo) => ({ photo, lng: Number(photo.gps?.lng), lat: Number(photo.gps?.lat) }));
        photoById = new Map(photos.map((photo) => [photo.id, photo]));
        syncMeta();
        if (destroyed) return;
        if (!index) return;
        index.load(
            points.map(({ photo, lng, lat }) => ({
                type: 'Feature',
                properties: { photoId: photo.id },
                geometry: { type: 'Point', coordinates: [lng, lat] }
            }))
        );
        if (!active) return;
        if (!fitted && points.length > 0) {
            fitted = true;
            fitToPoints();
        }
        render();
    };

    const init = async () => {
        try {
            const module = await import('supercluster');
            // 异步 import 返回前已经离开地图/销毁：不再接后续初始化
            if (destroyed) return;
            const Supercluster = module.default as unknown as new (opts?: Record<string, unknown>) => ClusterIndex;
            index = new Supercluster({ radius: 56, maxZoom: CLUSTER_AT });
            updateIndex();
        } catch (error) {
            if (destroyed) return;
            console.warn('[photo-map] 地图初始化失败:', error);
            if (failNode) {
                failNode.hidden = false;
                failNode.dataset.mapError = error instanceof Error ? error.message : String(error);
            }
            if (emptyNode) emptyNode.hidden = true;
        }
    };

    /** 只有真正进入地图视图且容器拿到尺寸后才开始加载。 */
    const ensureInit = () => {
        if (destroyed || initialised) return;
        const { width, height } = size();
        if (width <= 1 || height <= 1) return;
        initialised = true;
        void init();
    };

    // 拖拽 / 滚轮缩放：全部在 DOM 层完成，不需要 WebGL
    let dragging = false;
    let dragPointer = -1;
    let lastX = 0;
    let lastY = 0;

    stage.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || (event.target as Element | null)?.closest('.photo-map-pin, .photo-map-cluster')) return;
        dragging = true;
        dragPointer = event.pointerId;
        lastX = event.clientX;
        lastY = event.clientY;
        stage.setPointerCapture?.(event.pointerId);
    });
    stage.addEventListener('pointermove', (event) => {
        if (!dragging || event.pointerId !== dragPointer) return;
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        center.x -= dx;
        center.y -= dy;
        clampCenter();
        // 拖拽过程中只平移世界层；瓦片与标点等松手再重建
        applyTransform();
    });
    const endDrag = (event: PointerEvent) => {
        if (event.pointerId !== dragPointer) return;
        dragging = false;
        dragPointer = -1;
        try {
            stage.releasePointerCapture?.(event.pointerId);
        } catch {
            // pointercancel 之后捕获已自动释放
        }
        render();
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    stage.addEventListener(
        'wheel',
        (event) => {
            event.preventDefault();
            const rect = stage.getBoundingClientRect();
            const anchorX = event.clientX - rect.left - rect.width / 2;
            const anchorY = event.clientY - rect.top - rect.height / 2;
            zoomTo(camera.zoom + (event.deltaY < 0 ? 1 : -1), anchorX, anchorY);
        },
        { passive: false }
    );
    stage.addEventListener('dblclick', (event) => {
        const rect = stage.getBoundingClientRect();
        zoomTo(
            camera.zoom + 1,
            event.clientX - rect.left - rect.width / 2,
            event.clientY - rect.top - rect.height / 2
        );
    });
    zoomIn.addEventListener('click', () => zoomTo(camera.zoom + 1, 0, 0));
    zoomOut.addEventListener('click', () => zoomTo(camera.zoom - 1, 0, 0));

    const observer = new ResizeObserver(() => {
        if (destroyed) return;
        if (!active) return;
        ensureInit();
        if (initialised && index) render();
    });
    if (container) observer.observe(container);

    const applyTheme = () => {
        stage.classList.toggle('is-dark', isDarkTheme());
    };
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onThemeChange = () => applyTheme();
    const onSchemeChange = () => applyTheme();
    document.addEventListener('theme-changed', onThemeChange);
    media?.addEventListener?.('change', onSchemeChange);

    // 未进入地图视图时不 import supercluster、不请求 OSM 瓦片；只同步一下计数
    updateIndex();

    return {
        activate: () => {
            active = true;
            applyTheme();
            ensureInit();
            if (initialised && index) render();
            requestAnimationFrame(() => {
                if (!active || destroyed) return;
                ensureInit();
                if (initialised && index) render();
            });
        },
        deactivate: () => {
            active = false;
        },
        setPhotos: (next) => {
            photos = next;
            updateIndex();
        },
        destroy: () => {
            destroyed = true;
            active = false;
            observer.disconnect();
            document.removeEventListener('theme-changed', onThemeChange);
            media?.removeEventListener?.('change', onSchemeChange);
            stage.remove();
            zoomBox.remove();
            attribution.remove();
            tiles.clear();
            index = null;
        }
    };
}
