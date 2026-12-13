import { describe, expect, it } from 'vitest';

import {
    ARRANGEMENT_LABELS,
    availableArrangements,
    buildLayout,
    buildWall,
    wallInstances,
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

describe('按颜色排列（对齐 Afilmory spectrum）', () => {
    const colorPhoto = (id: string, hue: number, sat: number, light: number): CanvasPhoto => ({
        ...photos[0],
        id,
        aspect: 1.5,
        hue,
        sat,
        light
    });
    const columnsOf = (result: ReturnType<typeof buildLayout>) => {
        const byX = new Map<number, Array<{ id: string; hue: number; light: number }>>();
        for (const item of result.items) {
            const key = Math.round(item.rect.x);
            const photo = photosById(item.id);
            byX.set(key, [...(byX.get(key) || []), photo]);
        }
        return [...byX.entries()].sort((a, b) => a[0] - b[0]);
    };
    const photosById = (id: string) => {
        const all = [...photos, ...colorPhotos];
        return all.find((photo) => photo.id === id)!;
    };
    const colorPhotos: CanvasPhoto[] = [];

    it('不同色相桶不混列，列内按亮度从亮到暗', () => {
        colorPhotos.length = 0;
        colorPhotos.push(
            colorPhoto('h1', 10, 0.5, 0.3),
            colorPhoto('h2', 15, 0.5, 0.8),
            colorPhoto('h3', 20, 0.5, 0.5),
            colorPhoto('c1', 205, 0.5, 0.4),
            colorPhoto('c2', 210, 0.5, 0.9),
            colorPhoto('c3', 215, 0.5, 0.6),
            colorPhoto('w1', 300, 0.5, 0.7),
            colorPhoto('w2', 305, 0.5, 0.2)
        );
        const result = buildLayout(colorPhotos, 'color', options);
        const columns = columnsOf(result);
        expect(columns.length).toBeGreaterThan(1);
        for (const [, column] of columns) {
            const hues = column.map((photo) => photo.hue).sort((a, b) => a - b);
            expect(hues[hues.length - 1] - hues[0]).toBeLessThanOrEqual(60);
            for (let i = 1; i < column.length; i += 1) {
                expect(column[i - 1].light).toBeGreaterThanOrEqual(column[i].light);
            }
        }
    });

    it('不连续色相段之间留白', () => {
        colorPhotos.length = 0;
        colorPhotos.push(
            colorPhoto('a1', 10, 0.5, 0.5),
            colorPhoto('a2', 12, 0.5, 0.4),
            colorPhoto('b1', 300, 0.5, 0.5),
            colorPhoto('b2', 302, 0.5, 0.4)
        );
        const result = buildLayout(colorPhotos, 'color', options);
        const columns = columnsOf(result);
        const stride = options.tileWidth + options.gap;
        expect(columns.length).toBe(2);
        expect(columns[1][0] - columns[0][0]).toBeGreaterThan(stride * 1.2);
    });

    it('灰阶段与彩色段之间留白', () => {
        colorPhotos.length = 0;
        colorPhotos.push(
            colorPhoto('a1', 10, 0.5, 0.5),
            colorPhoto('a2', 12, 0.5, 0.4),
            colorPhoto('c1', 200, 0.5, 0.5),
            colorPhoto('n1', 0, 0.01, 0.6),
            colorPhoto('n2', 0, 0.01, 0.4)
        );
        const result = buildLayout(colorPhotos, 'color', options);
        const columns = columnsOf(result);
        const neutral = columns.find(([, column]) => column.some((photo) => photo.id.startsWith('n')));
        expect(neutral).toBeTruthy();
        const neutralIndex = columns.indexOf(neutral!);
        expect(neutralIndex).toBeGreaterThan(0);
        const stride = options.tileWidth + options.gap;
        expect(neutral![0] - columns[neutralIndex - 1][0]).toBeGreaterThan(stride * 1.2);
    });
});

describe('分组列数', () => {
    for (const [count, columns] of [
        [1, 1],
        [4, 2],
        [9, 3],
        [16, 4],
        [24, 5]
    ] as const) {
        it(`${count} 张同一相机分组 → ${columns} 列（平方根增长，不锁 4 列）`, () => {
            const many: CanvasPhoto[] = Array.from({ length: count }, (_, index) => ({
                ...photos[0],
                id: `same-${index}`,
                camera: 'SONY A7'
            }));
            const result = buildLayout(many, 'camera', options);
            const xs = new Set(result.items.map((item) => Math.round(item.rect.x)));
            expect(xs.size).toBe(columns);
        });
    }
});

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

    it('按相机 / 相册：分组标签带该组的时间跨度', () => {
        const camera = buildLayout(photos, 'camera', options);
        const sony = camera.islands.find((island) => island.label === 'SONY A7');
        expect(sony?.period).toBe('2026.05–2026.10');
        const album = buildLayout(photos, 'album', options);
        const mountain = album.islands.find((island) => island.label === '山野');
        expect(mountain?.period).toBe('2026.05–2026.10');
        // 日期分组本身已经是月份，不再重复时间
        const date = buildLayout(photos, 'date', options);
        expect(date.islands.every((island) => !island.period)).toBe(true);
    });

    it('按相机 / 相册：分组标签来自真实数据', () => {
        const camera = buildLayout(photos, 'camera', options);
        expect(camera.islands.map((island) => island.label).sort()).toEqual(['Apple iPhone', 'SONY A7', '未知相机']);
        const album = buildLayout(photos, 'album', options);
        expect(album.islands.map((island) => island.label).sort()).toEqual(['城市', '山野', '未归类']);
    });

    it('按日期：最早优先时月份群岛真实反转', () => {
        const newest = buildLayout(photos, 'date', { ...options, sortOrder: 'newest' });
        const oldest = buildLayout(photos, 'date', { ...options, sortOrder: 'oldest' });
        const months = (result: typeof newest) => result.islands.map((island) => island.label).filter((label) => label !== '时间未记录');
        expect(months(newest)).toEqual(['2026 年 10 月', '2026 年 5 月', '2026 年 1 月']);
        expect(months(oldest)).toEqual(['2026 年 1 月', '2026 年 5 月', '2026 年 10 月']);
        expect(months(oldest)).toEqual([...months(newest)].reverse());
    });

    it('分组包围盒把群岛外框与首排标题带一起纳入', () => {
        const result = buildLayout(photos, 'date', options);
        for (const island of result.islands) {
            expect(island.rect.x).toBeGreaterThanOrEqual(0);
            expect(island.rect.y).toBeGreaterThanOrEqual(0);
            expect(island.rect.x + island.rect.w).toBeLessThanOrEqual(result.bounds.w + 0.001);
            expect(island.rect.y + island.rect.h).toBeLessThanOrEqual(result.bounds.h + 0.001);
        }
        const firstRowY = Math.min(...result.items.map((item) => item.rect.y));
        expect(firstRowY).toBeGreaterThanOrEqual(options.labelHeight);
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

describe('无限照片墙（周期 + 水平循环）', () => {
    const opts = { tileWidth: 200, gap: 8, islandGap: 80, labelHeight: 34, viewportAspect: 1.6 };

    it('每一列的周期等于列内照片高度加间距之和', () => {
        const wall = buildWall(photos, opts, { w: 1200, h: 900 });
        expect(wall.columns.length).toBeGreaterThan(0);
        for (const column of wall.columns) {
            const height = column.items.reduce((sum, item) => sum + item.h + wall.gap, 0);
            expect(column.period).toBeCloseTo(Math.max(height, wall.columnWidth), 5);
            expect(column.offset).toBeGreaterThanOrEqual(0);
            expect(column.offset).toBeLessThan(column.period);
        }
    });

    it('只返回与可视矩形相交、且可以无限重复的实例', () => {
        const wall = buildWall(photos, opts, { w: 1200, h: 900 });
        const near = wallInstances(wall, photos, { x: 0, y: 0, w: 800, h: 600 });
        expect(near.length).toBeGreaterThan(0);
        for (const instance of near) {
            const { rect } = instance;
            expect(rect.x + rect.w > 0 && rect.x < 800).toBe(true);
            expect(rect.y + rect.h > 0 && rect.y < 600).toBe(true);
            expect(photos.map((photo) => photo.id)).toContain(instance.photoId);
        }
        // 拖到很远的地方仍然有照片：水平按列循环、垂直按周期循环
        const far = wallInstances(wall, photos, { x: 10000, y: 8000, w: 800, h: 600 });
        expect(far.length).toBeGreaterThan(0);
        for (const instance of far) {
            expect(instance.rect.x).toBeGreaterThan(10000 - wall.stride);
        }
    });

    it('同一个矩形取两次结果一致（纯函数、可重复渲染）', () => {
        const wall = buildWall(photos, opts, { w: 1200, h: 900 });
        const a = wallInstances(wall, photos, { x: -400, y: -300, w: 1000, h: 700 });
        const b = wallInstances(wall, photos, { x: -400, y: -300, w: 1000, h: 700 });
        expect(b.map((item) => item.key)).toEqual(a.map((item) => item.key));
    });

    it('空列表不产生任何实例', () => {
        const wall = buildWall([], opts, { w: 1200, h: 900 });
        expect(wall.columns).toEqual([]);
        expect(wallInstances(wall, [], { x: 0, y: 0, w: 800, h: 600 })).toEqual([]);
    });

    it('少图（2–3 张）时列数按目标列数，不随补齐循环膨胀', () => {
        const minPeriod = { w: 1200, h: 900 };
        const stride = opts.tileWidth + opts.gap;
        const expectedColumns = Math.max(1, Math.ceil(minPeriod.w / stride));
        for (const count of [2, 3]) {
            const few = photos.slice(0, count);
            const wall = buildWall(few, opts, minPeriod);
            expect(wall.columns).toHaveLength(expectedColumns);
            for (const column of wall.columns) {
                const height = column.items.reduce((sum, item) => sum + item.h + wall.gap, 0);
                expect(height).toBeGreaterThanOrEqual(minPeriod.h);
                expect(column.items.length).toBeGreaterThan(count);
            }
            // 同一列里同一张照片可重复出现，实例 key 必须唯一
            const rect = { x: 0, y: 0, w: 1200, h: 900 };
            const instances = wallInstances(wall, few, rect);
            expect(instances.length).toBeGreaterThan(0);
            expect(new Set(instances.map((instance) => instance.key)).size).toBe(instances.length);
        }
    });
});
