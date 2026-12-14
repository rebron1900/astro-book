import { describe, expect, it } from 'vitest';

import { matchesPhotoFilters, sortPhotos, type PhotoFilterState } from '../../src/lib/photos/filter';
import { cameraOf, focalBucket, lensOf, yearOf } from '../../src/lib/photos/meta';
import type { PhotoItem } from '../../src/lib/photos/types';

const photo = (overrides: Partial<PhotoItem> = {}): PhotoItem => ({
    id: 'p',
    albumIds: [],
    albumSlugs: [],
    width: 1500,
    height: 1000,
    originalUrl: 'https://example.com/original.webp',
    thumbUrl: 'https://example.com/thumb.webp',
    ...overrides
});

const filters = (overrides: Partial<PhotoFilterState> = {}): PhotoFilterState => ({
    search: '',
    album: '',
    year: '',
    camera: '',
    lens: '',
    focal: '',
    tags: [],
    tagMode: 'or',
    ...overrides
});

describe('相册筛选', () => {
    const jieqi = photo({ id: 'j', albumSlugs: ['jieqi'] });
    const leiduo = photo({ id: 'l', albumSlugs: ['leiduomanying'] });
    const both = photo({ id: 'b', albumSlugs: ['jieqi', 'neijiang-travel'] });

    it('空 slug 表示全部相册', () => {
        expect(matchesPhotoFilters(jieqi, filters())).toBe(true);
        expect(matchesPhotoFilters(leiduo, filters())).toBe(true);
    });

    it('按 slug 精确匹配，不按标题或前缀模糊匹配', () => {
        expect(matchesPhotoFilters(jieqi, filters({ album: 'jieqi' }))).toBe(true);
        expect(matchesPhotoFilters(leiduo, filters({ album: 'jieqi' }))).toBe(false);
        expect(matchesPhotoFilters(leiduo, filters({ album: 'leiduo' }))).toBe(false);
    });

    it('多相册照片命中其中任意一个即可', () => {
        expect(matchesPhotoFilters(both, filters({ album: 'jieqi' }))).toBe(true);
        expect(matchesPhotoFilters(both, filters({ album: 'neijiang-travel' }))).toBe(true);
        expect(matchesPhotoFilters(both, filters({ album: 'leiduomanying' }))).toBe(false);
    });

    it('相册与年份、搜索、相机等条件叠加为 AND', () => {
        const target = photo({
            id: 't',
            albumSlugs: ['jieqi'],
            title: '立春',
            city: '内江',
            dateTaken: '2026-02-04T08:00:00.000Z',
            exif: { make: 'FUJIFILM', model: 'X-T5', lens: 'XF 28mm F2.8', focalLength: '28mm' }
        });
        expect(
            matchesPhotoFilters(
                target,
                filters({ album: 'jieqi', year: '2026', search: '立春', camera: 'FUJIFILM X-T5', lens: 'XF 28mm F2.8', focal: '24–35mm' })
            )
        ).toBe(true);
        expect(matchesPhotoFilters(target, filters({ album: 'jieqi', year: '2025' }))).toBe(false);
        expect(matchesPhotoFilters(target, filters({ album: 'jieqi', search: '雨水' }))).toBe(false);
        expect(matchesPhotoFilters(target, filters({ album: 'leiduomanying', year: '2026' }))).toBe(false);
    });
});

describe('筛选辅助函数', () => {
    it('年份取 dateTaken 前四位，缺失返回空串', () => {
        expect(yearOf(photo({ dateTaken: '2026-12-13T10:00:00.000Z' }))).toBe('2026');
        expect(yearOf(photo({ dateTaken: null }))).toBe('');
    });

    it('相机按 make + model 归一，model 已带 make 时不重复', () => {
        expect(cameraOf(photo({ exif: { make: 'FUJIFILM', model: 'X-T5' } }))).toBe('FUJIFILM X-T5');
        expect(cameraOf(photo({ exif: { make: 'Apple', model: 'iPhone 15 Pro' } }))).toBe('Apple iPhone 15 Pro');
        expect(cameraOf(photo({ exif: { make: 'Apple', model: 'Apple iPhone 15 Pro' } }))).toBe('Apple iPhone 15 Pro');
        expect(cameraOf(photo())).toBe('');
    });

    it('镜头取 EXIF lens，焦段按毫米分桶', () => {
        expect(lensOf(photo({ exif: { lens: 'XF 23mm F1.4' } }))).toBe('XF 23mm F1.4');
        expect(focalBucket(photo({ exif: { focalLength: '16mm' } }))).toBe('<24mm');
        expect(focalBucket(photo({ exif: { focalLength: '23mm' } }))).toBe('<24mm');
        expect(focalBucket(photo({ exif: { focalLength: '28mm' } }))).toBe('24–35mm');
        expect(focalBucket(photo({ exif: { focalLength: '50mm' } }))).toBe('35–70mm');
        expect(focalBucket(photo({ exif: { focalLength: '85mm' } }))).toBe('70–135mm');
        expect(focalBucket(photo({ exif: { focalLength: '200mm' } }))).toBe('≥135mm');
        expect(focalBucket(photo())).toBe('');
    });
});

describe('筛选结果排序', () => {
    const newest = photo({ id: 'newest', dateTaken: '2026-12-01T10:00:00.000Z' });
    const middle = photo({ id: 'middle', dateTaken: '2025-05-03T10:00:00.000Z' });
    const oldest = photo({ id: 'oldest', dateTaken: '2020-01-01T10:00:00.000Z' });
    const missing = photo({ id: 'missing', dateTaken: '' });

    it('最新优先，缺失日期排最后', () => {
        expect(sortPhotos([middle, missing, newest, oldest], 'newest').map((item) => item.id)).toEqual([
            'newest',
            'middle',
            'oldest',
            'missing'
        ]);
    });

    it('最早优先，缺失日期按 0 排最前（沿用原有顺序）', () => {
        expect(sortPhotos([middle, missing, newest, oldest], 'oldest').map((item) => item.id)).toEqual([
            'missing',
            'oldest',
            'middle',
            'newest'
        ]);
    });

    it('不修改传入数组', () => {
        const input = [middle, newest];
        sortPhotos(input, 'oldest');
        expect(input.map((item) => item.id)).toEqual(['middle', 'newest']);
    });
});

describe('按评分筛选', () => {
    const p5 = photo({ id: 'p5' });
    const p3 = photo({ id: 'p3' });
    const pNone = photo({ id: 'p0' });
    const ratings = {
        p5: { avg: 4.8, count: 4 },
        p3: { avg: 3.2, count: 2 }
    };
    const base = { search: '', album: '', year: '', camera: '', lens: '', focal: '', tags: [], tagMode: 'or' as const };

    it('按四舍五入星级与未评分精确过滤', () => {
        expect(matchesPhotoFilters(p5, { ...base, rating: '5' }, ratings)).toBe(true);
        expect(matchesPhotoFilters(p3, { ...base, rating: '5' }, ratings)).toBe(false);
        expect(matchesPhotoFilters(p3, { ...base, rating: '3' }, ratings)).toBe(true);
        expect(matchesPhotoFilters(pNone, { ...base, rating: '0' }, ratings)).toBe(true);
        expect(matchesPhotoFilters(p5, { ...base, rating: '0' }, ratings)).toBe(false);
    });
});
