/* 运动地图范围过滤、上下文回退与隐私范围的纯计算函数 */
import type { FilterSpecification } from 'mapbox-gl';
import { recordsInScope, type ExerciseRecord, type ExerciseScope } from '../../exercise';
import { NO_MATCH, PRIVACY_CITIES } from './constants';
import type { Bounds, RouteData } from './types';

/** base 层：单条记录时只显示同月路线作上下文，其余范围显示全部路线做淡淡底图 */
export function baseLayerFilter(scope: ExerciseScope, records: readonly ExerciseRecord[]): FilterSpecification | null {
    if (scope.kind !== 'record') return null;
    const record = records.find((item) => item.id === scope.id);
    if (!record) return null;
    return ['==', ['get', 'month'], record.month];
}

export function focusLayerFilter(ids: readonly string[]): FilterSpecification {
    return ids.length ? ['in', ['get', 'id'], ['literal', [...ids]]] : NO_MATCH;
}

export function hoverLayerFilter(hoverId: string | null): FilterSpecification {
    return hoverId ? ['==', ['get', 'id'], hoverId] : NO_MATCH;
}

/** scope 内（且有轨迹的）记录 id */
export function routeIdsInScope(scope: ExerciseScope, records: readonly ExerciseRecord[], data: RouteData | null): string[] {
    if (!data) return [];
    const ids: string[] = [];
    for (const record of recordsInScope(records as ExerciseRecord[], scope)) {
        if (data.ids.has(record.id)) ids.push(record.id);
    }
    return ids;
}

/** scope 没有轨迹时的上下文范围：单条记录 -> 同月，周/日 -> 当月，年 -> 全年 */
export function contextRouteIds(scope: ExerciseScope, records: readonly ExerciseRecord[], data: RouteData | null): string[] {
    if (!data) return [];

    let month: string | null = null;
    let year: number | null = null;

    if (scope.kind === 'record') {
        const record = records.find((item) => item.id === scope.id);
        month = record ? record.month : null;
    } else if (scope.kind === 'week' || scope.kind === 'day') {
        month = scope.date.slice(0, 7);
    } else if (scope.kind === 'year') {
        year = scope.year;
    }
    if (month === null && year === null) return [];

    const ids: string[] = [];
    for (const record of records) {
        if (!data.ids.has(record.id)) continue;
        if (month !== null && record.month !== month) continue;
        if (year !== null && record.year !== year) continue;
        ids.push(record.id);
    }
    return ids;
}

/** 合并一组轨迹的包围盒 */
export function boundsForRouteIds(ids: readonly string[], bounds: ReadonlyMap<string, Bounds> | undefined): Bounds | null {
    if (!bounds) return null;
    let minLng = Number.POSITIVE_INFINITY;
    let minLat = Number.POSITIVE_INFINITY;
    let maxLng = Number.NEGATIVE_INFINITY;
    let maxLat = Number.NEGATIVE_INFINITY;
    let found = false;

    for (const id of ids) {
        const box = bounds.get(id);
        if (!box) continue;
        found = true;
        minLng = Math.min(minLng, box[0][0]);
        minLat = Math.min(minLat, box[0][1]);
        maxLng = Math.max(maxLng, box[1][0]);
        maxLat = Math.max(maxLat, box[1][1]);
    }

    return found
        ? [
              [minLng, minLat],
              [maxLng, maxLat]
          ]
        : null;
}

/** 当前范围轨迹是否命中需要隐私图层过滤的城市（只比较包围盒，不外传坐标） */
export function scopeHitsPrivacyCity(scope: ExerciseScope, records: readonly ExerciseRecord[], bounds: ReadonlyMap<string, Bounds> | undefined): boolean {
    if (!PRIVACY_CITIES.length) return false;
    const scoped = recordsInScope(records as ExerciseRecord[], scope);
    return scoped.some((record) => {
        const box = bounds?.get(record.id);
        if (!box) return false;
        return PRIVACY_CITIES.some((city) => {
            const [minLng, minLat] = box[0];
            const [maxLng, maxLat] = box[1];
            return maxLng >= city.bounds[0] && minLng <= city.bounds[2] && maxLat >= city.bounds[1] && minLat <= city.bounds[3];
        });
    });
}
