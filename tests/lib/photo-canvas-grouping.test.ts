import { describe, expect, it } from 'vitest';

import { groupPhotos, availableArrangements } from '../../src/lib/vendor/photo-canvas/layouts/grouping';
import { createGroupedLayout } from '../../src/lib/vendor/photo-canvas/layouts/grouped';
import type { CanvasPhoto } from '../../src/lib/vendor/photo-canvas/types';

const photo = (overrides: Partial<CanvasPhoto> = {}): CanvasPhoto => ({
    id: 'p',
    aspectRatio: 1.5,
    thumbnailUrl: 'https://example.com/thumb.webp',
    thumbHash: null,
    dateTaken: '',
    camera: null,
    tags: [],
    place: null,
    album: null,
    ...overrides
});

const GROUPED_OPTIONS = {
    columnWidth: 220,
    gap: 12,
    islandGap: 260,
    labelHeight: 56,
    aspect: 1.5
};

describe('漫游画布分组（vendor 适配）', () => {
    it('按相册分组，缺失相册归入「未分类」', () => {
        const photos = [
            photo({ id: 'a', album: '节气' }),
            photo({ id: 'b', album: '节气' }),
            photo({ id: 'c', album: '内江一日游' }),
            photo({ id: 'd', album: null })
        ];
        const groups = groupPhotos(photos, 'album');
        expect(groups.map((group) => group.label)).toEqual(['节气', '内江一日游', '未分类']);
        expect(groups[0].photoIndexes).toEqual([0, 1]);
        expect(groups[2].kind).toBe('missing');
        expect(groups[2].photoIndexes).toEqual([3]);
    });

    it('按月分组使用中文标题，缺失日期归入「未知日期」', () => {
        const photos = [
            photo({ id: 'a', dateTaken: '2026-12-02T10:00:00.000Z' }),
            photo({ id: 'b', dateTaken: '2026-12-01T10:00:00.000Z' }),
            photo({ id: 'c', dateTaken: '2026-11-20T10:00:00.000Z' }),
            photo({ id: 'd', dateTaken: '' })
        ];
        const groups = groupPhotos(photos, 'month');
        expect(groups.map((group) => group.label)).toEqual(['2026 年 12 月', '2026 年 11 月', '未知日期']);
        expect(groups[0].photoIndexes).toEqual([0, 1]);
        expect(groups[2].kind).toBe('missing');
    });

    it('日期分组顺序跟随 setPhotos 的排序方向（最新 / 最早）', () => {
        const newestFirst = [
            photo({ id: 'new', dateTaken: '2026-12-02T10:00:00.000Z' }),
            photo({ id: 'old', dateTaken: '2025-05-03T10:00:00.000Z' })
        ];
        const oldestFirst = [...newestFirst].reverse();
        expect(groupPhotos(newestFirst, 'month').map((group) => group.label)).toEqual([
            '2026 年 12 月',
            '2025 年 5 月'
        ]);
        expect(groupPhotos(oldestFirst, 'month').map((group) => group.label)).toEqual([
            '2025 年 5 月',
            '2026 年 12 月'
        ]);
        // 组内顺序同样保持传入顺序，排序按钮切换后照片跟着翻转
        expect(groupPhotos(newestFirst, 'month')[0].photoIndexes).toEqual([0]);
        expect(groupPhotos(oldestFirst, 'month')[1].photoIndexes).toEqual([1]);
    });

    it('缺失相机归入「未知器材」', () => {
        const groups = groupPhotos([photo({ id: 'x', camera: null })], 'camera');
        expect(groups.map((group) => group.label)).toEqual(['未知器材']);
    });

    it('群岛布局透传标题、张数与非月份分组的时间跨度', () => {
        const photos = [
            photo({ id: 'a', album: '节气', dateTaken: '2026-12-02T10:00:00.000Z' }),
            photo({ id: 'b', album: '节气', dateTaken: '2026-11-02T10:00:00.000Z' }),
            photo({ id: 'c', album: null, dateTaken: '' })
        ];
        const layout = createGroupedLayout(groupPhotos(photos, 'album'), photos, GROUPED_OPTIONS);
        expect(layout.islands.map((island) => island.label)).toEqual(['节气', '未分类']);
        expect(layout.islands[0].count).toBe(2);
        expect(layout.islands[0].period).toBe('2026.11–2026.12');
        expect(layout.islands[1].kind).toBe('missing');
        // 每张照片只出现一次，实例 id 带分组前缀
        expect(new Set(layout.instances.map((instance) => instance.photoIndex)).size).toBe(3);
        expect(layout.instances[0].key.startsWith('g:')).toBe(true);
        expect(layout.bounds.w).toBeGreaterThan(0);
        expect(layout.bounds.h).toBeGreaterThan(0);
    });

    it('availableArrangements 暴露相册与月份，数据为空时只有照片墙', () => {
        const rich = availableArrangements([
            photo({ id: 'a', album: '节气', dateTaken: '2026-12-01', camera: 'Xiaomi 14' })
        ]);
        expect(rich).toContain('wall');
        expect(rich).toContain('color');
        expect(rich).toContain('month');
        expect(rich).toContain('camera');
        expect(rich).toContain('album');
        expect(rich).toContain('rating');
        expect(availableArrangements([])).toEqual(['wall']);
    });

    it('按评分分组按 5→1 星降序排列，未评分置底', () => {
        const photos = [
            photo({ id: 'p2', rating: 2 }),
            photo({ id: 'p5', rating: 5 }),
            photo({ id: 'p0', rating: 0 }),
            photo({ id: 'p4', rating: 4 })
        ];
        const groups = groupPhotos(photos, 'rating');
        expect(groups.map((group) => group.label)).toEqual(['5 星', '4 星', '2 星', '未评分']);
        expect(groups[3].kind).toBe('missing');
    });
});
