import { describe, expect, it } from 'vitest';

import {
    UNASSIGNED_ALBUM,
    activeAdminFilterCount,
    adminFacetsOf,
    createAdminFilters,
    matchesAdminFilters,
    pruneSelectedIds,
    type AdminFilters
} from '../../src/components/photos/admin/filter';
import type { Photo } from '../../src/components/photos/admin/types';

const photo = (overrides: Partial<Photo> = {}): Photo => ({
    id: 'p',
    visibility: 'public',
    bucket: 'public',
    albumIds: [],
    title: '示例照片',
    caption: '',
    city: '',
    tags: [],
    ...overrides
});

const filters = (patch: Partial<AdminFilters> = {}): AdminFilters => ({
    ...createAdminFilters(),
    ...patch
});

const albums = { a1: '冬日散步', a2: '海边合集' };
const context = { albumTitles: albums };

describe('后台多维筛选：关键词搜索字段', () => {
    const base = photo({
        id: 'base',
        title: '立春的清晨',
        caption: '薄雾里的街道',
        city: '内江',
        albumIds: ['a1', 'a2'],
        tags: ['城市', '晨光'],
        originalFilename: 'IMG_20260204.jpg',
        originalKey: 'photos/pub/2026/02/ph_abc/orig.jpg',
        exif: { make: 'FUJIFILM', model: 'X-T5', lens: 'XF 23mm F1.4', focalLength: '23mm' }
    });

    it('覆盖标题、描述、城市、相机、镜头、相册名、标签、文件名', () => {
        for (const search of [
            '立春',
            '薄雾',
            '内江',
            'FUJIFILM X-T5',
            'XF 23mm',
            '冬日散步',
            '海边合集',
            '晨光',
            'IMG_20260204',
            'orig.jpg'
        ]) {
            expect(matchesAdminFilters(base, filters({ search }), context), search).toBe(true);
        }
        expect(matchesAdminFilters(base, filters({ search: '不存在的词' }), context)).toBe(false);
    });

    it('搜索忽略首尾空白与大小写', () => {
        expect(matchesAdminFilters(base, filters({ search: '  imG_2026  ' }), context)).toBe(true);
    });
});

describe('后台多维筛选：相册、可见性、年份、器材、评分', () => {
    const target = photo({
        id: 't',
        visibility: 'private',
        albumIds: ['a1'],
        dateTaken: '2026-02-04T08:00:00.000Z',
        exif: { make: 'FUJIFILM', model: 'X-T5', lens: 'XF 23mm F1.4', focalLength: '28mm' }
    });
    const unassigned = photo({ id: 'u', albumIds: [], visibility: 'public' });

    it('按相册：指定相册、未归类、全部', () => {
        expect(matchesAdminFilters(target, filters({ albumId: 'a1' }), context)).toBe(true);
        expect(matchesAdminFilters(target, filters({ albumId: 'a2' }), context)).toBe(false);
        expect(matchesAdminFilters(target, filters({ albumId: UNASSIGNED_ALBUM }), context)).toBe(false);
        expect(matchesAdminFilters(unassigned, filters({ albumId: UNASSIGNED_ALBUM }), context)).toBe(true);
        expect(matchesAdminFilters(unassigned, filters({ albumId: 'a1' }), context)).toBe(false);
    });

    it('按可见性', () => {
        expect(matchesAdminFilters(target, filters({ visibility: 'private' }), context)).toBe(true);
        expect(matchesAdminFilters(target, filters({ visibility: 'public' }), context)).toBe(false);
        expect(matchesAdminFilters(target, filters({ visibility: 'all' }), context)).toBe(true);
    });

    it('按年份、相机、镜头、焦段分桶', () => {
        expect(matchesAdminFilters(target, filters({ year: '2026' }), context)).toBe(true);
        expect(matchesAdminFilters(target, filters({ year: '2025' }), context)).toBe(false);
        expect(matchesAdminFilters(target, filters({ camera: 'FUJIFILM X-T5' }), context)).toBe(true);
        expect(matchesAdminFilters(target, filters({ lens: 'XF 23mm F1.4' }), context)).toBe(true);
        expect(matchesAdminFilters(target, filters({ focal: '24–35mm' }), context)).toBe(true);
        expect(matchesAdminFilters(target, filters({ focal: '<24mm' }), context)).toBe(false);
    });

    it('按评分分档与未评分（0）筛选', () => {
        const ratings = { t: { avg: 4.6, count: 3 }, u: { avg: 2.4, count: 1 } };
        expect(matchesAdminFilters(target, filters({ rating: '5' }), { ...context, ratings })).toBe(true);
        expect(matchesAdminFilters(target, filters({ rating: '4' }), { ...context, ratings })).toBe(false);
        expect(matchesAdminFilters(target, filters({ rating: '0' }), { ...context, ratings })).toBe(false);
        expect(matchesAdminFilters(unassigned, filters({ rating: '0' }), { ...context, ratings: { u: { avg: 2.4, count: 1 } } })).toBe(false);
        const noRating = photo({ id: 'none' });
        expect(matchesAdminFilters(noRating, filters({ rating: '0' }), { ...context, ratings })).toBe(true);
    });

    it('多条件跨维度 AND 叠加', () => {
        expect(
            matchesAdminFilters(
                target,
                filters({ albumId: 'a1', visibility: 'private', year: '2026', camera: 'FUJIFILM X-T5', focal: '24–35mm' }),
                context
            )
        ).toBe(true);
        expect(matchesAdminFilters(target, filters({ albumId: 'a1', year: '2025' }), context)).toBe(false);
    });
});

describe('后台多维筛选：标签、打标状态与来源', () => {
    const mixed = photo({
        id: 'm',
        tags: ['海边', '日落'],
        tagStatus: 'done',
        tagSource: 'ai'
    });
    const empty = photo({ id: 'e', tags: [], tagStatus: 'failed', tagSource: '' });

    it('多选标签支持 OR / AND（忽略大小写）', () => {
        const or = filters({ tags: ['夜景', '日落'] });
        expect(matchesAdminFilters(mixed, or)).toBe(true);
        expect(matchesAdminFilters(empty, or)).toBe(false);
        const and = filters({ tags: ['海边', '日落'], tagMode: 'and' });
        expect(matchesAdminFilters(mixed, and)).toBe(true);
        expect(matchesAdminFilters(photo({ id: 'x', tags: ['海边'] }), and)).toBe(false);
        const caseInsensitive = filters({ tags: ['海边', 'SUNSET'] });
        expect(matchesAdminFilters(photo({ id: 'y', tags: ['海边', 'sunset'] }), caseInsensitive)).toBe(true);
    });

    it('「无标签」快捷筛选只命中空标签照片', () => {
        expect(matchesAdminFilters(empty, filters({ untagged: true }))).toBe(true);
        expect(matchesAdminFilters(mixed, filters({ untagged: true }))).toBe(false);
    });

    it('按 tagStatus 精确筛选', () => {
        for (const status of ['done', 'pending', 'processing', 'failed'] as const) {
            expect(matchesAdminFilters(mixed, filters({ tagStatus: status }))).toBe(status === 'done');
            expect(matchesAdminFilters(empty, filters({ tagStatus: status }))).toBe(status === 'failed');
        }
    });

    it('按 tagSource 筛选，含无来源', () => {
        expect(matchesAdminFilters(mixed, filters({ tagSource: 'ai' }))).toBe(true);
        expect(matchesAdminFilters(mixed, filters({ tagSource: 'manual' }))).toBe(false);
        expect(matchesAdminFilters(empty, filters({ tagSource: 'none' }))).toBe(true);
        expect(matchesAdminFilters(mixed, filters({ tagSource: 'none' }))).toBe(false);
    });
});

describe('后台筛选辅助：激活计数、动态选项、选中项清理', () => {
    it('统计激活维度数量', () => {
        expect(activeAdminFilterCount(createAdminFilters())).toBe(0);
        expect(
            activeAdminFilterCount(
                filters({
                    search: '海',
                    albumId: 'a1',
                    visibility: 'public',
                    year: '2026',
                    camera: 'X-T5',
                    lens: 'XF 23',
                    focal: '<24mm',
                    rating: '5',
                    tags: ['海边', '日落'],
                    untagged: true,
                    tagStatus: 'done',
                    tagSource: 'ai'
                })
            )
        ).toBe(12);
    });

    it('从当前作用域推导年份降序、相机、镜头、焦段与标签频次', () => {
        const list = [
            photo({
                id: '1',
                dateTaken: '2024-01-01',
                tags: ['海边', '日落'],
                exif: { make: 'Apple', model: 'iPhone 15', lens: 'iPhone 15 lens', focalLength: '24mm' }
            }),
            photo({
                id: '2',
                dateTaken: '2026-03-01',
                tags: ['海边'],
                exif: { make: 'FUJIFILM', model: 'X-T5', lens: 'XF 23mm', focalLength: '120mm' }
            }),
            photo({ id: '3', dateTaken: '2025-06-01', exif: { make: 'Apple', model: 'iPhone 15', focalLength: '50mm' } })
        ];
        const facets = adminFacetsOf(list, { 2: { avg: 4.5, count: 2 } });
        expect(facets.years).toEqual(['2026', '2025', '2024']);
        expect(facets.cameras).toEqual(['Apple iPhone 15', 'FUJIFILM X-T5']);
        expect(facets.lenses).toContain('XF 23mm');
        expect(facets.focals).toEqual(['24–35mm', '35–70mm', '70–135mm']);
        expect(facets.tags[0]).toEqual({ tag: '海边', count: 2 });
        expect(facets.ratedCount).toBe(1);
    });

    it('清理不在筛选结果中的已选 id', () => {
        const list = [photo({ id: 'a' }), photo({ id: 'b' })];
        expect(pruneSelectedIds(['a', 'x'], list)).toEqual(['a']);
        const same = ['a', 'b'];
        expect(pruneSelectedIds(same, list)).toBe(same);
    });
});
