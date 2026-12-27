import type * as MapboxGL from 'mapbox-gl';
import { DEM_SOURCE, HILLSHADE_LAYER } from './map-shared';
import { safeMapOp } from './map-op';

/** 开/关 3D 地形与山体阴影图层；样式不支持时通过 safeMapOp 降级为纯俯仰。 */
export function applyMapTerrain(map: MapboxGL.Map, enabled: boolean, label = '地图地形切换'): void {
    safeMapOp(
        label,
        () => {
            if (!map.getSource(DEM_SOURCE)) {
                map.addSource(DEM_SOURCE, {
                    type: 'raster-dem',
                    url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
                    tileSize: 512,
                    maxzoom: 14
                });
            }
            if (!map.getLayer(HILLSHADE_LAYER)) {
                map.addLayer({
                    id: HILLSHADE_LAYER,
                    type: 'hillshade',
                    source: DEM_SOURCE,
                    layout: { visibility: 'none' },
                    paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#4a4a4a' }
                });
            }
            map.setLayoutProperty(HILLSHADE_LAYER, 'visibility', enabled ? 'visible' : 'none');
            map.setTerrain(enabled ? { source: DEM_SOURCE, exaggeration: 1.4 } : (null as unknown as undefined));
        },
        undefined
    );
}

/** 销毁前显式移除地形与阴影图层，避免地形状态残留到下一次进入。 */
export function clearMapTerrain(map: MapboxGL.Map, label = '地图地形清理'): void {
    safeMapOp(
        label,
        () => {
            map.setTerrain(null as unknown as undefined);
            if (map.getLayer(HILLSHADE_LAYER)) map.removeLayer(HILLSHADE_LAYER);
            if (map.getSource(DEM_SOURCE)) map.removeSource(DEM_SOURCE);
        },
        undefined
    );
}
