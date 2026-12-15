import { describe, expect, it } from 'vitest';

import { groupPhotoIndexesForInstance } from '../../src/lib/vendor/photo-canvas/group-scope';
import { createGroupedLayout } from '../../src/lib/vendor/photo-canvas/layouts/grouped';
import { groupPhotos } from '../../src/lib/vendor/photo-canvas/layouts/grouping';
import { createSpectrumLayout } from '../../src/lib/vendor/photo-canvas/layouts/spectrum';
import type { PhotoColor } from '../../src/lib/vendor/photo-canvas/color';
import type { CanvasPhoto } from '../../src/lib/vendor/photo-canvas/types';
import { resolveLightboxList } from '../../src/lib/photos/lightbox-scope';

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

const groupedLayout = (photos: CanvasPhoto[], dimension: Parameters<typeof groupPhotos>[1]) =>
    createGroupedLayout(groupPhotos(photos, dimension), photos, GROUPED_OPTIONS);

const instanceKeyInIsland = (
    layout: ReturnType<typeof createGroupedLayout>,
    islandKey: string,
    photoIndex: number
) => {
    const key = layout.instances.find(
        (instance) => instance.photoIndex === photoIndex && instance.key.startsWith(`g:${islandKey}:`)
    )?.key;
    if (!key) throw new Error(`missing instance for ${islandKey}/${photoIndex}`);
    return key;
};

describe('漫游分组点击作用域提取', () => {
    it('相册分组只返回被点击群岛的照片，顺序与布局实例一致', () => {
        const photos = [
            photo({ id: 'a1', album: '节气' }),
            photo({ id: 'b1', album: '内江一日游' }),
            photo({ id: 'a2', album: '节气' }),
            photo({ id: 'a3', album: '节气' })
        ];
        const layout = groupedLayout(photos, 'album');
        const albumIsland = layout.islands.find((island) => island.label === '节气')!;
        const key = instanceKeyInIsland(layout, albumIsland.key, 0);
        expect(groupPhotoIndexesForInstance(layout, key)).toEqual([0, 2, 3]);
    });

    it('分组内排序翻转后灯箱顺序同步（月份最新 / 最早优先）', () => {
        const newestFirst = [
            photo({ id: 'd1', dateTaken: '2026-12-02T10:00:00.000Z' }),
            photo({ id: 'm1', dateTaken: '2026-11-20T10:00:00.000Z' }),
            photo({ id: 'd2', dateTaken: '2026-12-01T10:00:00.000Z' })
        ];
        const oldestFirst = [...newestFirst].reverse();

        const newestLayout = groupedLayout(newestFirst, 'month');
        const newestIsland = newestLayout.islands.find((island) => island.label === '2026 年 12 月')!;
        const newestKey = instanceKeyInIsland(newestLayout, newestIsland.key, 0);
        const newestScope = groupPhotoIndexesForInstance(newestLayout, newestKey)!;
        expect(newestScope).toEqual([0, 2]);
        expect(newestScope.map((index) => newestFirst[index].id)).toEqual(['d1', 'd2']);

        const oldestLayout = groupedLayout(oldestFirst, 'month');
        const oldestIsland = oldestLayout.islands.find((island) => island.label === '2026 年 12 月')!;
        const oldestKey = instanceKeyInIsland(oldestLayout, oldestIsland.key, 2);
        const oldestScope = groupPhotoIndexesForInstance(oldestLayout, oldestKey)!;
        expect(oldestScope).toEqual([0, 2]);
        expect(oldestScope.map((index) => oldestFirst[index].id)).toEqual(['d2', 'd1']);
    });

    it('同一张照片属于多个标签群岛时，按被点击的实例精准定位所属群岛', () => {
        const photos = [
            photo({ id: 'a', tags: ['海边', '日落'] }),
            photo({ id: 'b', tags: ['海边'] }),
            photo({ id: 'c', tags: ['城市'] })
        ];
        const layout = groupedLayout(photos, 'tag');
        const beach = layout.islands.find((island) => island.label === '海边')!;
        const sunset = layout.islands.find((island) => island.label === '日落')!;

        const beachKey = instanceKeyInIsland(layout, beach.key, 0);
        const sunsetKey = instanceKeyInIsland(layout, sunset.key, 0);
        expect(beachKey).not.toBe(sunsetKey);

        expect(groupPhotoIndexesForInstance(layout, beachKey)).toEqual([0, 1]);
        expect(groupPhotoIndexesForInstance(layout, sunsetKey)).toEqual([0]);
    });

    it('缺失分组与「其他」合并分组都能按各自群岛取作用域', () => {
        const missingLayout = groupedLayout(
            [photo({ id: 'a', album: '节气' }), photo({ id: 'b', album: null }), photo({ id: 'c', album: null })],
            'album'
        );
        const missing = missingLayout.islands.find((island) => island.kind === 'missing')!;
        expect(groupPhotoIndexesForInstance(missingLayout, instanceKeyInIsland(missingLayout, missing.key, 1))).toEqual([
            1, 2
        ]);

        const many = Array.from({ length: 61 }, (_, index) => photo({ id: `p${index}`, tags: [`标签${index}`] }));
        const cappedLayout = groupedLayout(many, 'tag');
        const other = cappedLayout.islands.find((island) => island.key === 'other')!;
        const otherKey = cappedLayout.instances.find((instance) => instance.key.startsWith(`g:${other.key}:`))!.key;
        const expected = cappedLayout.instances
            .filter((instance) => instance.key.startsWith(`g:${other.key}:`))
            .map((instance) => instance.photoIndex);
        expect(groupPhotoIndexesForInstance(cappedLayout, otherKey)).toEqual(expected);
        expect(expected.length).toBeGreaterThan(0);
    });

    it('色彩光谱没有群岛，整组按布局实例顺序返回全部照片', () => {
        const photos = [
            photo({ id: 'a' }),
            photo({ id: 'b' }),
            photo({ id: 'c' }),
            photo({ id: 'd' }),
            photo({ id: 'e' })
        ];
        const colors: PhotoColor[] = [
            { h: 350, s: 0.8, l: 0.5 },
            { h: 10, s: 0.7, l: 0.4 },
            { h: 200, s: 0.6, l: 0.6 },
            { h: 0, s: 0, l: 0.2 },
            { h: 0, s: 0, l: 0.8 }
        ];
        const layout = createSpectrumLayout(photos, colors, { columnWidth: 220, gap: 12, aspect: 1.5 });
        expect(layout.islands).toEqual([]);
        const expected = layout.instances.map((instance) => instance.photoIndex);
        const scope = groupPhotoIndexesForInstance(layout, layout.instances[0].key);
        expect(scope).toEqual(expected);
        expect(new Set(scope).size).toBe(photos.length);
    });

    it('照片墙 / 非分组布局 / 未知实例 key 返回 null，交由调用方回退全部照片', () => {
        const photos = [photo({ id: 'a', album: '节气' }), photo({ id: 'b', album: '节气' })];
        const layout = groupedLayout(photos, 'album');
        expect(groupPhotoIndexesForInstance(null, 'g:v-0:0')).toBeNull();
        expect(groupPhotoIndexesForInstance(layout, null)).toBeNull();
        expect(groupPhotoIndexesForInstance(layout, '')).toBeNull();
        expect(groupPhotoIndexesForInstance(layout, 'g:missing-island:0')).toBeNull();
        expect(groupPhotoIndexesForInstance(layout, 'x:0')).toBeNull();
    });
});

describe('灯箱列表解析', () => {
    const filtered = [
        { id: 'a' },
        { id: 'b' },
        { id: 'c' },
        { id: 'd' }
    ];

    it('传入分组作用域时只加载组内照片，并保持作用域顺序', () => {
        const selection = resolveLightboxList(filtered, 'c', ['d', 'c', 'b']);
        expect(selection).toEqual({ list: [{ id: 'd' }, { id: 'c' }, { id: 'b' }], index: 1 });
    });

    it('作用域内重复 id 去重，失效 id 忽略', () => {
        const selection = resolveLightboxList(filtered, 'b', ['c', 'c', 'gone', 'b']);
        expect(selection).toEqual({ list: [{ id: 'c' }, { id: 'b' }], index: 1 });
    });

    it('未传作用域或作用域失效时回退当前筛选条件下的全部照片', () => {
        expect(resolveLightboxList(filtered, 'c')).toEqual({ list: filtered, index: 2 });
        expect(resolveLightboxList(filtered, 'a', [])).toEqual({ list: filtered, index: 0 });
        expect(resolveLightboxList(filtered, 'a', ['b', 'c'])).toEqual({ list: filtered, index: 0 });
    });

    it('全部照片里也找不到点击照片时返回 null', () => {
        expect(resolveLightboxList(filtered, 'missing')).toBeNull();
        expect(resolveLightboxList(filtered, 'missing', ['a', 'b'])).toBeNull();
    });
});
