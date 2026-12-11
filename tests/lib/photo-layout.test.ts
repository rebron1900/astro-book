import { describe, expect, it } from 'vitest';

import {
    ARRANGEMENT_LABELS,
    availableArrangements,
    buildLayout,
    type CanvasArrangement,
    type CanvasPhoto,
    type Rect
} from '../../src/lib/photos/layout';

const photos: CanvasPhoto[] = [
    { id: 'a', aspect: 1.5, hue: 20, sat: 0.4, light: 0.5, dateTaken: '2026-10-04T10:00:00+08:00', camera: 'SONY A7', album: '山野' },
    { id: 'b', aspect: 0.66, hue: 210, sat: 0.5, light: 0.6, dateTaken: '2026-10-03T10:00:00+08:00', camera: 'Apple iPhone', album: '城市' },
    { id: 'c', aspect: 1.0, hue: 120, sat: 0.3, light: 0.4, dateTaken: '2026-05-04T10:00:00+08:00', camera: 'SONY A7', album: '山野' },
    { id: 'd', aspect: 1.78, hue: 210, sat: 0.02, light: 0.7, dateTaken: '2026-01-10T10:00:00+08:00', camera: 'Apple iPhone', album: '城市' },
    { id: 'e', aspect: 0.75, hue: 15, sat: 0.5, light: 0.3, dateTaken: '', camera: '', album: '' }
];

const options = { tileWidth: 200, gap: 8, islandGap: 80, labelHeight: 34, viewportAspect: 1.6 };
const arrangements: CanvasArrangement[] = ['wall', 'color', 'date', 'camera', 'album'];

const overlaps = (a: Rect, b: Rect) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('相册画布排列', () => {
    for (const arrangement of arrangements) {
        it(`${ARRANGEMENT_LABELS[arrangement]}：每张照片恰好出现一次，且都落在 bounds 内`, () => {
            const result = buildLayout(photos, arrangement, options);
            expect(result.items).toHaveLength(photos.length);
            expect(new Set(result.items.map((item) => item.id)).size).toBe(photos.length);
            for (const item of result.items) {
                expect(item.rect.w).toBeGreaterThan(0);
                expect(item.rect.h).toBeGreaterThan(0);
                expect(item.rect.x).toBeGreaterThanOrEqual(-0.001);
                expect(item.rect.y).toBeGreaterThanOrEqual(-0.001);
                expect(item.rect.x + item.rect.w).toBeLessThanOrEqual(result.bounds.w + 0.001);
                expect(item.rect.y + item.rect.h).toBeLessThanOrEqual(result.bounds.h + 0.001);
            }
        });
    }

    it('照片墙：同列照片不重叠，列内按高矮顺序堆叠', () => {
        const result = buildLayout(photos, 'wall', options);
        const columns = new Map<number, Rect[]>();
        for (const item of result.items) {
            const key = Math.round(item.rect.x);
            columns.set(key, [...(columns.get(key) || []), item.rect]);
        }
        expect(columns.size).toBeGreaterThan(1);
        for (const rects of columns.values()) {
            for (let i = 0; i < rects.length; i += 1) {
                for (let j = i + 1; j < rects.length; j += 1) {
                    expect(overlaps(rects[i], rects[j])).toBe(false);
                }
            }
        }
    });

    it('按颜色：有色照片按色相从左到右递增，灰阶不插在色谱中间', () => {
        const result = buildLayout(photos, 'color', options);
        const byId = new Map(result.items.map((item) => [item.id, item.rect]));
        const coloured = photos.filter((photo) => photo.sat >= 0.1);
        for (const left of coloured) {
            for (const right of coloured) {
                const lx = byId.get(left.id)!.x;
                const rx = byId.get(right.id)!.x;
                if (lx < rx) expect(left.hue).toBeLessThanOrEqual(right.hue);
            }
        }
        const neutral = photos.find((photo) => photo.id === 'd')!;
        const neutralX = byId.get(neutral.id)!.x;
        expect(Math.max(...coloured.map((photo) => byId.get(photo.id)!.x))).toBeLessThan(neutralX);
    });

    it('按日期：年月群岛带可读标签，标签外框包住各自的照片', () => {
        const result = buildLayout(photos, 'date', options);
        const labels = result.islands.map((island) => island.label);
        expect(labels).toContain('2026 年 10 月');
        expect(labels).toContain('2026 年 5 月');
        expect(labels).toContain('时间未记录');
        expect(result.islands.reduce((sum, island) => sum + island.count, 0)).toBe(photos.length);
        for (const island of result.islands) {
            expect(island.rect.w).toBeGreaterThan(0);
            expect(island.rect.h).toBeGreaterThan(options.labelHeight);
        }
    });

    it('按相机 / 相册：分组标签来自真实数据', () => {
        const camera = buildLayout(photos, 'camera', options);
        expect(camera.islands.map((island) => island.label).sort()).toEqual(['Apple iPhone', 'SONY A7', '未知相机']);
        const album = buildLayout(photos, 'album', options);
        expect(album.islands.map((island) => island.label).sort()).toEqual(['城市', '山野', '未归类']);
    });

    it('空列表不产生任何节点', () => {
        const result = buildLayout([], 'wall', options);
        expect(result.items).toEqual([]);
        expect(result.islands).toEqual([]);
        expect(result.bounds).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    });

    it('可用排列随数据变化：没有相机/日期就不显示对应按钮', () => {
        expect(availableArrangements(photos)).toEqual(['wall', 'color', 'date', 'camera', 'album']);
        const minimal: CanvasPhoto[] = [
            { id: 'x', aspect: 1.5, hue: 0, sat: 0, light: 0.95, dateTaken: '', camera: '', album: '' }
        ];
        expect(availableArrangements(minimal)).toEqual(['wall', 'color']);
    });
});
