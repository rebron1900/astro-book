/**
 * 相册浏览器的筛选与排序（纯函数，无 DOM，可在 Node 里单测）。
 *
 * 与 `photos-explorer.ts` 共用同一份口径：相册按 `photo.albumSlugs` 的 slug
 * 精确匹配，年份/相机/镜头/焦段来自 `src/lib/photos/meta.ts`；标签支持
 * 多选 OR（任一命中）/ AND（全部命中）。筛选面板、回退静态墙、灯箱共用这里的结果。
 */
import { cameraOf, focalBucket, lensOf, yearOf } from './meta';
import type { PhotoItem, PhotoSortOrder } from './types';

export type TagFilterMode = 'or' | 'and';

export type PhotoFilterState = {
    search: string;
    /** 相册 slug；空串表示全部相册 */
    album: string;
    year: string;
    camera: string;
    lens: string;
    focal: string;
    /** 评分分档筛选：'' 不限，'5'..'1' 对应星级，'0' 表示未评分 */
    rating?: string;
    /** 选中的标签；空数组表示不限 */
    tags: string[];
    /** 多选标签的匹配方式：任一命中 / 全部命中 */
    tagMode: TagFilterMode;
};

const tagsOf = (photo: PhotoItem): string[] => (Array.isArray(photo.tags) ? photo.tags : []);

export interface PhotoRatingBucketSource {
    avg: number;
    count: number;
}

/** 单张照片是否命中当前筛选；所有条件是 AND，同组单选，标签组按 tagMode。 */
export function matchesPhotoFilters(
    photo: PhotoItem,
    filters: PhotoFilterState,
    ratings?: Record<string, PhotoRatingBucketSource>
): boolean {
    const search = filters.search.trim().toLowerCase();
    if (search) {
        const haystack = [
            photo.title || '',
            photo.caption || '',
            photo.city || '',
            cameraOf(photo),
            lensOf(photo),
            ...(photo.albumSlugs || []),
            ...tagsOf(photo)
        ]
            .join(' ')
            .toLowerCase();
        if (!haystack.includes(search)) return false;
    }
    if (filters.album && !(photo.albumSlugs || []).includes(filters.album)) return false;
    if (filters.year && yearOf(photo) !== filters.year) return false;
    if (filters.camera && cameraOf(photo) !== filters.camera) return false;
    if (filters.lens && lensOf(photo) !== filters.lens) return false;
    if (filters.focal && focalBucket(photo) !== filters.focal) return false;
    if (filters.rating) {
        const entry = ratings?.[photo.id];
        const bucket = entry && entry.count > 0 && entry.avg > 0 ? Math.min(5, Math.max(1, Math.round(entry.avg))) : 0;
        if (String(bucket) !== filters.rating) return false;
    }

    const selected = (Array.isArray(filters.tags) ? filters.tags : []).filter(Boolean);
    if (selected.length > 0) {
        const own = new Set(tagsOf(photo).map((tag) => tag.toLowerCase()));
        const mode = filters.tagMode === 'and' ? 'and' : 'or';
        const hit = mode === 'and' ? selected.every((tag) => own.has(tag.toLowerCase())) : selected.some((tag) => own.has(tag.toLowerCase()));
        if (!hit) return false;
    }
    return true;
}

/** 标签频次表：按出现次数降序、同频按中文排序，供筛选抽屉渲染。 */
export function tagCountsOf(photos: PhotoItem[]): Array<{ tag: string; count: number }> {
    const counts = new Map<string, { tag: string; count: number }>();
    for (const photo of photos) {
        for (const tag of tagsOf(photo)) {
            if (!tag) continue;
            const key = tag.toLowerCase();
            const entry = counts.get(key);
            if (entry) entry.count += 1;
            else counts.set(key, { tag, count: 1 });
        }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
}

/** 按拍摄时间排序；缺失日期按 0 处理，保持与原有画布顺序一致。 */
export function sortPhotos(list: PhotoItem[], order: PhotoSortOrder): PhotoItem[] {
    return [...list].sort((a, b) => {
        const at = Date.parse(a.dateTaken || '') || 0;
        const bt = Date.parse(b.dateTaken || '') || 0;
        return order === 'oldest' ? at - bt : bt - at;
    });
}
