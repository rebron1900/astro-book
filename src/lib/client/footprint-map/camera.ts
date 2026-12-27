import type { FootprintPlace } from '../../footprint';
import { FOCUS_ZOOM, TILT_BEARING } from './constants';

export type LngLatBounds = [[number, number], [number, number]];

/** 全部足迹点的最小包围盒（空数组返回 null） */
export function boundsForPlaces(places: readonly FootprintPlace[]): LngLatBounds | null {
    if (places.length === 0) return null;
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const place of places) {
        minLng = Math.min(minLng, place.lng);
        maxLng = Math.max(maxLng, place.lng);
        minLat = Math.min(minLat, place.lat);
        maxLat = Math.max(maxLat, place.lat);
    }
    return [
        [minLng, minLat],
        [maxLng, maxLat]
    ];
}

export const WORLD_QUERY_BOUNDS: [number, number, number, number] = [-180, -85, 180, 85];

/** 视口地理范围外扩 50%（给容器尺寸为 0 或 bounds 缺失时退回全世界） */
export function expandedQueryBounds(
    containerSize: { clientWidth: number; clientHeight: number },
    edges: { west: number; south: number; east: number; north: number } | null
): [number, number, number, number] {
    if (!containerSize.clientWidth || !containerSize.clientHeight || !edges) return [...WORLD_QUERY_BOUNDS];
    const { west, east, south, north } = edges;
    if (![west, east, south, north].every(Number.isFinite)) return [...WORLD_QUERY_BOUNDS];
    const padLng = (east - west) * 0.5;
    const padLat = (north - south) * 0.5;
    return [Math.max(-180, west - padLng), Math.max(-85, south - padLat), Math.min(180, east + padLng), Math.min(85, north + padLat)];
}

export function focusCameraOptions(place: FootprintPlace, pitch: number): { center: [number, number]; zoom: number; pitch: number; bearing: number } {
    return { center: [place.lng, place.lat], zoom: FOCUS_ZOOM, pitch, bearing: TILT_BEARING };
}

export function easeOutCubic(t: number): number {
    const v = Math.min(1, Math.max(0, t));
    return 1 - (1 - v) ** 3;
}

export function interpolateCenter(from: { lng: number; lat: number }, to: { lng: number; lat: number }, fraction: number): [number, number] {
    const t = easeOutCubic(fraction);
    return [from.lng + (to.lng - from.lng) * t, from.lat + (to.lat - from.lat) * t];
}
