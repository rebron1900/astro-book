import { describe, expect, it } from 'vitest';

import { fitCameraToPoints } from '../../src/lib/photos/map-projection';

describe('照片地图自动取景', () => {
    it('没有带 GPS 的照片时不返回相机', () => {
        expect(fitCameraToPoints([], 800, 600)).toBeNull();
    });

    it('跨度极大或容器没有尺寸时停在 MIN_ZOOM，不会锁死在高层级', () => {
        const world = [
            { lat: -80, lng: -179 },
            { lat: 80, lng: 179 }
        ];
        // 容器为 0 时 17→2 的每一层都放不下，旧实现会保留初始 MAX_ZOOM 再夹到 10
        expect(fitCameraToPoints(world, 0, 0)?.zoom).toBe(2);
        expect(fitCameraToPoints(world, 1, 1)?.zoom).toBe(2);
    });

    it('同一城市的点自动放大，且中心落在点的中间', () => {
        const camera = fitCameraToPoints(
            [
                { lat: 30.2, lng: 120.1 },
                { lat: 30.3, lng: 120.2 }
            ],
            800,
            600
        );
        expect(camera).not.toBeNull();
        // 自动取景最多到 10 级，足够看清同一城市，又不会把底图放成马赛克
        expect(camera!.zoom).toBeGreaterThan(5);
        expect(camera!.zoom).toBeLessThanOrEqual(10);
        expect(camera!.lat).toBeCloseTo(30.25, 5);
        expect(camera!.lng).toBeCloseTo(120.15, 5);
    });
});
