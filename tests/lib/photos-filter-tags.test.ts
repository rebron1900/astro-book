import { describe, expect, it } from 'vitest';
import { matchesPhotoFilters, tagCountsOf, type PhotoFilterState } from '../../src/lib/photos/filter';
import type { PhotoItem } from '../../src/lib/photos/types';

const photo = (id: string, tags: string[]): PhotoItem => ({
    id,
    albumIds: [],
    albumSlugs: [],
    width: 100,
    height: 100,
    originalUrl: `https://cdn.test/${id}.jpg`,
    thumbUrl: `https://cdn.test/${id}-thumb.jpg`,
    tags
});

const base = (patch: Partial<PhotoFilterState> = {}): PhotoFilterState => ({
    search: '',
    album: '',
    year: '',
    camera: '',
    lens: '',
    focal: '',
    tags: [],
    tagMode: 'or',
    ...patch
});

describe('标签筛选', () => {
    const sea = photo('a', ['海边', '日落']);
    const city = photo('b', ['城市', '夜景']);
    const mixed = photo('c', ['海边', '城市']);

    it('未选标签时不限制', () => {
        expect(matchesPhotoFilters(sea, base())).toBe(true);
    });

    it('OR 模式：任一命中即可', () => {
        const filters = base({ tags: ['海边', '夜景'] });
        expect(matchesPhotoFilters(sea, filters)).toBe(true);
        expect(matchesPhotoFilters(city, filters)).toBe(true);
        expect(matchesPhotoFilters(photo('d', ['森林']), filters)).toBe(false);
    });

    it('AND 模式：必须全部命中', () => {
        const filters = base({ tags: ['海边', '城市'], tagMode: 'and' });
        expect(matchesPhotoFilters(mixed, filters)).toBe(true);
        expect(matchesPhotoFilters(sea, filters)).toBe(false);
        expect(matchesPhotoFilters(city, filters)).toBe(false);
    });

    it('搜索关键词命中标签', () => {
        expect(matchesPhotoFilters(sea, base({ search: '日落' }))).toBe(true);
        expect(matchesPhotoFilters(sea, base({ search: '森林' }))).toBe(false);
    });

    it('标签频次按次数降序、同频按中文排序', () => {
        expect(tagCountsOf([sea, city, mixed])).toEqual([
            { tag: '城市', count: 2 },
            { tag: '海边', count: 2 },
            { tag: '日落', count: 1 },
            { tag: '夜景', count: 1 }
        ]);
    });
});
