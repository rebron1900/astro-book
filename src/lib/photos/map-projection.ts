/**
 * 照片地图的纯投影几何（Web Mercator，无 DOM，可在 Node 里单测）。
 *
 * 只做坐标换算与自动取景，不碰瓦片/DOM；地图控制器负责渲染与交互。
 */
import { clamp } from './meta';

export const TILE = 256;
export const MAX_LAT = 85.05112878;
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 17;
/** 自动取景最多放大到这一级：足够看清同一城市，又不会把底图放成马赛克。 */
export const FIT_MAX_ZOOM = 10;

export interface LatLng {
    lat: number;
    lng: number;
}

export interface WorldPoint {
    x: number;
    y: number;
}

/** 经纬度 → 该缩放层级下的世界像素坐标。 */
export function project(lat: number, lng: number, zoom: number): WorldPoint {
    const size = TILE * 2 ** zoom;
    const sin = Math.sin((clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180);
    return {
        x: ((lng + 180) / 360) * size,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size
    };
}

/** 世界像素坐标 → 经纬度。 */
export function unproject(x: number, y: number, zoom: number): LatLng {
    const size = TILE * 2 ** zoom;
    const n = Math.PI - (2 * Math.PI * y) / size;
    return {
        lng: (x / size) * 360 - 180,
        lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
    };
}

/** 自动取景的纯几何：初始 zoom 必须是 MIN_ZOOM，避免跨度大/容器为 0 时锁死在最大层级。 */
export function fitCameraToPoints(
    points: LatLng[],
    width: number,
    height: number
): (LatLng & { zoom: number }) | null {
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
        zoom: clamp(zoom, MIN_ZOOM, FIT_MAX_ZOOM)
    };
}
