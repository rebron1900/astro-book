/**
 * 管理台多维筛选口径（纯函数，零 DOM 依赖，可在 Node 单测）。
 *
 * 与公开相册页共用 `meta.ts` 的年份/相机/镜头/焦段口径；管理台额外提供
 * 相册、可见性、评分、无标签、AI 打标状态与来源筛选。
 */
import { tagCountsOf } from '../../../lib/photos/filter';
import { cameraOf, focalBucket, lensOf, yearOf } from '../../../lib/photos/meta';
import type { PhotoItem } from '../../../lib/photos/types';
import { fileOf } from './format';
import type { Photo } from './types';

/** 管理台 Photo 与公开 PhotoItem 共用元信息字段；元信息纯函数只读取其中一部分。 */
const asItem = (photo: Photo): PhotoItem => photo as unknown as PhotoItem;

export const UNASSIGNED_ALBUM = '__unassigned__';

export type AdminTagMode = 'or' | 'and';
export type AdminVisibility = 'all' | 'public' | 'private';
export type AdminTagStatus = '' | 'done' | 'pending' | 'processing' | 'failed';
export type AdminTagSource = '' | 'ai' | 'manual' | 'xmp' | 'none';

export interface AdminFilters {
    search: string;
    /** '' 全部 / UNASSIGNED_ALBUM 未归类 / 相册 id */
    albumId: string;
    visibility: AdminVisibility;
    year: string;
    camera: string;
    lens: string;
    focal: string;
    /** '' 不限 / '5'..'1' 星级 / '0' 未评分 */
    rating: string;
    tags: string[];
    tagMode: AdminTagMode;
    /** 仅看没有任何标签的照片 */
    untagged: boolean;
    tagStatus: AdminTagStatus;
    tagSource: AdminTagSource;
}

export interface RatingBucketSource {
    avg: number;
    count: number;
}

export interface AdminFilterContext {
    ratings?: Record<string, RatingBucketSource>;
    albumTitles?: Record<string, string>;
}

export function createAdminFilters(): AdminFilters {
    return {
        search: '',
        albumId: '',
        visibility: 'all',
        year: '',
        camera: '',
        lens: '',
        focal: '',
        rating: '',
        tags: [],
        tagMode: 'or',
        untagged: false,
        tagStatus: '',
        tagSource: ''
    };
}

export function ratingBucketOfEntry(entry?: RatingBucketSource | null): number {
    if (!entry || entry.count <= 0 || entry.avg <= 0) return 0;
    return Math.min(5, Math.max(1, Math.round(entry.avg)));
}

/** 当前激活的筛选条件数量（每个维度计 1，用于工具栏角标）。 */
export function activeAdminFilterCount(filters: AdminFilters): number {
    const count = [
        filters.search.trim(),
        filters.albumId,
        filters.visibility !== 'all' ? filters.visibility : '',
        filters.year,
        filters.camera,
        filters.lens,
        filters.focal,
        filters.rating,
        filters.tags.length > 0 ? 'tags' : '',
        filters.untagged ? 'untagged' : '',
        filters.tagStatus,
        filters.tagSource
    ].filter(Boolean).length;
    return count;
}

/** 单张照片是否命中管理台筛选；跨维度 AND，标签组按 tagMode。 */
export function matchesAdminFilters(photo: Photo, filters: AdminFilters, context: AdminFilterContext = {}): boolean {
    const search = filters.search.trim().toLowerCase();
    if (search) {
        const albumNames = (photo.albumIds || []).map((id) => context.albumTitles?.[id] || '');
        if (photo.album?.title) albumNames.push(photo.album.title);
        const haystack = [
            photo.title || '',
            photo.caption || '',
            photo.city || '',
            cameraOf(asItem(photo)),
            lensOf(asItem(photo)),
            ...albumNames,
            ...(Array.isArray(photo.tags) ? photo.tags : []),
            photo.originalFilename || '',
            fileOf(photo)
        ]
            .join(' ')
            .toLowerCase();
        if (!haystack.includes(search)) return false;
    }

    if (filters.albumId === UNASSIGNED_ALBUM) {
        if ((photo.albumIds || []).length > 0) return false;
    } else if (filters.albumId && !(photo.albumIds || []).includes(filters.albumId)) {
        return false;
    }
    if (filters.visibility !== 'all' && photo.visibility !== filters.visibility) return false;
    if (filters.year && yearOf(asItem(photo)) !== filters.year) return false;
    if (filters.camera && cameraOf(asItem(photo)) !== filters.camera) return false;
    if (filters.lens && lensOf(asItem(photo)) !== filters.lens) return false;
    if (filters.focal && focalBucket(asItem(photo)) !== filters.focal) return false;
    if (filters.rating !== '') {
        const bucket = ratingBucketOfEntry(context.ratings?.[photo.id]);
        if (String(bucket) !== filters.rating) return false;
    }

    const ownTags = Array.isArray(photo.tags) ? photo.tags.filter(Boolean) : [];
    if (filters.untagged && ownTags.length > 0) return false;
    const selected = filters.tags.filter(Boolean);
    if (selected.length > 0) {
        const own = new Set(ownTags.map((tag) => tag.toLowerCase()));
        const hit =
            filters.tagMode === 'and'
                ? selected.every((tag) => own.has(tag.toLowerCase()))
                : selected.some((tag) => own.has(tag.toLowerCase()));
        if (!hit) return false;
    }

    if (filters.tagStatus && (photo.tagStatus || '') !== filters.tagStatus) return false;
    if (filters.tagSource) {
        if (filters.tagSource === 'none') {
            if (photo.tagSource) return false;
        } else if (photo.tagSource !== filters.tagSource) {
            return false;
        }
    }
    return true;
}

export interface AdminFacets {
    years: string[];
    cameras: string[];
    lenses: string[];
    /** 按固定焦段区间顺序排列，只保留当前作用域出现过的桶 */
    focals: string[];
    tags: Array<{ tag: string; count: number }>;
    /** 当前作用域内有评分的照片数 */
    ratedCount: number;
}

const FOCAL_ORDER = ['<24mm', '24–35mm', '35–70mm', '70–135mm', '≥135mm'];

function uniqueSorted(values: string[]): string[] {
    return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 从当前作用域照片动态推导筛选项。 */
export function adminFacetsOf(photos: Photo[], ratings?: Record<string, RatingBucketSource>): AdminFacets {
    const years = uniqueSorted(photos.map((photo) => yearOf(asItem(photo)))).sort((a, b) => b.localeCompare(a));
    const cameras = uniqueSorted(photos.map((photo) => cameraOf(asItem(photo))));
    const lenses = uniqueSorted(photos.map((photo) => lensOf(asItem(photo))));
    const presentFocals = new Set(photos.map((photo) => focalBucket(asItem(photo))).filter(Boolean));
    const orderedFocals = [
        ...FOCAL_ORDER.filter((bucket) => presentFocals.has(bucket)),
        ...[...presentFocals].filter((bucket) => !FOCAL_ORDER.includes(bucket)).sort((a, b) => a.localeCompare(b, 'zh-CN'))
    ];
    const tags = tagCountsOf(photos.map(asItem));
    const ratedCount = photos.filter((photo) => ratingBucketOfEntry(ratings?.[photo.id]) > 0).length;
    return { years, cameras, lenses, focals: orderedFocals, tags, ratedCount };
}

/** 过滤掉已不在当前筛选结果里的选中 id，保持选中项与可见列表一致。 */
export function pruneSelectedIds(selectedIds: string[], filteredPhotos: Photo[]): string[] {
    if (selectedIds.length === 0) return selectedIds;
    const visible = new Set(filteredPhotos.map((photo) => photo.id));
    const next = selectedIds.filter((id) => visible.has(id));
    return next.length === selectedIds.length ? selectedIds : next;
}
