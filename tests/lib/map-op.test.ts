import { describe, expect, it, vi, afterEach } from 'vitest';
import { isExpectedMapOperationError, safeMapOp, safeMapOpAsync, sanitizeMapErrorDetail } from '../../src/lib/utils/map-op';
import { applyMapTerrain, clearMapTerrain } from '../../src/lib/utils/map-terrain';
import { DEM_SOURCE, HILLSHADE_LAYER } from '../../src/lib/utils/map-shared';
import type * as MapboxGL from 'mapbox-gl';

describe('safeMapOp / safeMapOpAsync', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('成功路径直接返回返回值且不打印告警', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(safeMapOp('正常操作', () => 42, 0)).toBe(42);
        expect(warn).not.toHaveBeenCalled();
    });

    it('非预期同步异常返回 fallback 并输出脱敏 warn（坐标与 URL 不外泄）', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = safeMapOp(
            '更新镜头 104.6123456,29.3456789',
            () => {
                throw new Error('WebGL buffer failed at 104.654321,29.876543 https://api.mapbox.com/styles/v1/secret?token=pk.abc');
            },
            'fallback'
        );
        expect(result).toBe('fallback');
        expect(warn).toHaveBeenCalledTimes(1);
        const text = warn.mock.calls[0][0] as string;
        expect(text).toContain('已降级');
        expect(text).not.toContain('104.654321');
        expect(text).not.toContain('104.6123456');
        expect(text).not.toContain('token=pk.abc');
        expect(text).toContain('[url]');
        expect(text).toContain('[coord]');
    });

    it('切样式 / 销毁阶段可预期异常静默降级，不打 warn', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(isExpectedMapOperationError(new Error('Style is not done loading'))).toBe(true);
        expect(isExpectedMapOperationError(new Error("The source 'ex-routes' does not exist in this style."))).toBe(true);
        expect(
            safeMapOp(
                '移除图层',
                () => {
                    throw new Error('Layer ex-replay does not exist');
                },
                'skipped'
            )
        ).toBe('skipped');
        expect(warn).not.toHaveBeenCalled();
    });

    it('safeMapOpAsync 覆盖 resolve 与 reject 两条路径', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await expect(safeMapOpAsync('异步成功', async () => 'ok', 'fallback')).resolves.toBe('ok');
        expect(warn).not.toHaveBeenCalled();
        await expect(
            safeMapOpAsync(
                '异步失败',
                async () => {
                    throw new Error('network unreachable 113.123456');
                },
                null
            )
        ).resolves.toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('sanitizeMapErrorDetail 截断超长错误文本', () => {
        const detail = sanitizeMapErrorDetail(new Error('x'.repeat(500)));
        expect(detail.length).toBeLessThanOrEqual(180);
    });
});

describe('map-terrain 共享地形图层助手', () => {
    function mockMap() {
        const sources = new Map<string, unknown>();
        const layers = new Map<string, { id: string }>();
        return {
            sources,
            layers,
            addSource: vi.fn((id: string, spec: unknown) => sources.set(id, spec)),
            getSource: vi.fn((id: string) => sources.get(id)),
            removeSource: vi.fn((id: string) => sources.delete(id)),
            addLayer: vi.fn((spec: { id: string }) => layers.set(spec.id, spec)),
            getLayer: vi.fn((id: string) => layers.get(id)),
            removeLayer: vi.fn((id: string) => layers.delete(id)),
            setLayoutProperty: vi.fn(),
            setTerrain: vi.fn(),
            setLayoutShouldThrow: false
        };
    }

    it('开启与关闭地形补齐 DEM / hillshade 并设置 visibility 与 terrain 参数', () => {
        const map = mockMap();
        applyMapTerrain(map as unknown as MapboxGL.Map, true);
        expect(map.sources.has(DEM_SOURCE)).toBe(true);
        expect(map.layers.has(HILLSHADE_LAYER)).toBe(true);
        expect(map.setLayoutProperty).toHaveBeenLastCalledWith(HILLSHADE_LAYER, 'visibility', 'visible');
        expect(map.setTerrain).toHaveBeenLastCalledWith({ source: DEM_SOURCE, exaggeration: 1.4 });

        applyMapTerrain(map as unknown as MapboxGL.Map, false);
        expect(map.setLayoutProperty).toHaveBeenLastCalledWith(HILLSHADE_LAYER, 'visibility', 'none');
        expect(map.setTerrain).toHaveBeenLastCalledWith(null);
        // 再次调用不重复 addSource / addLayer
        expect(map.addSource).toHaveBeenCalledTimes(1);
        expect(map.addLayer).toHaveBeenCalledTimes(1);
    });

    it('clearMapTerrain 清理地形与图层；图层不支持 visibility 时通过 safeMapOp 降级不抛错', () => {
        const map = mockMap();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        map.setLayoutProperty.mockImplementationOnce(() => {
            throw new Error('Invalid layer property layout boom');
        });
        expect(() => applyMapTerrain(map as unknown as MapboxGL.Map, true)).not.toThrow();
        expect(warn).toHaveBeenCalledTimes(1);

        applyMapTerrain(map as unknown as MapboxGL.Map, true);
        clearMapTerrain(map as unknown as MapboxGL.Map);
        expect(map.sources.has(DEM_SOURCE)).toBe(false);
        expect(map.layers.has(HILLSHADE_LAYER)).toBe(false);
        expect(map.setTerrain).toHaveBeenLastCalledWith(null);
        warn.mockRestore();
    });
});
