/**
 * 相册浏览器的筛选与排序（纯函数，无 DOM，可在 Node 里单测）。
 *
 * 与 `photos-explorer.ts` 共用同一份口径：相册按 `photo.albumSlugs` 的 slug
 * 精确匹配，年份取 `dateTaken` 前四位，相机按 `make + model` 归一，镜头取
 * EXIF `lens`，焦段按毫米数分桶。筛选面板、回退静态墙、灯箱共用这里的结果。
 */
import type { PhotoItem } from '../../api/stores/photos';

export type PhotoSortOrder = 'newest' | 'oldest';

export type PhotoFilterState = {
    search: string;
    /** 相册 slug；空串表示全部相册 */
    album: string;
    year: string;
    camera: string;
    lens: string;
    focal: string;
};

export function cameraOf(photo: PhotoItem): string {
    const make = String(photo.exif?.make || '').trim();
    const model = String(photo.exif?.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
}

export function lensOf(photo: PhotoItem): string {
    return String(photo.exif?.lens || '');
}

export function focalBucket(photo: PhotoItem): string {
    const match = /(\d+(?:\.\d+)?)/.exec(String(photo.exif?.focalLength || ''));
    if (!match) return '';
    const mm = Number(match[1]);
    if (!Number.isFinite(mm)) return '';
    if (mm < 24) return '<24mm';
    if (mm < 35) return '24–35mm';
    if (mm < 70) return '35–70mm';
    if (mm < 135) return '70–135mm';
    return '≥135mm';
}

export function yearOf(photo: PhotoItem): string {
    return (/^(\d{4})/.exec(photo.dateTaken || '') || [])[1] || '';
}

/** 单张照片是否命中当前筛选；所有条件是 AND，同组单选。 */
export function matchesPhotoFilters(photo: PhotoItem, filters: PhotoFilterState): boolean {
    const search = filters.search.trim().toLowerCase();
    if (search) {
        const haystack = [photo.title || '', photo.caption || '', photo.city || '', cameraOf(photo), lensOf(photo), ...(photo.albumSlugs || [])]
            .join(' ')
            .toLowerCase();
        if (!haystack.includes(search)) return false;
    }
    if (filters.album && !(photo.albumSlugs || []).includes(filters.album)) return false;
    if (filters.year && yearOf(photo) !== filters.year) return false;
    if (filters.camera && cameraOf(photo) !== filters.camera) return false;
    if (filters.lens && lensOf(photo) !== filters.lens) return false;
    if (filters.focal && focalBucket(photo) !== filters.focal) return false;
    return true;
}

/** 按拍摄时间排序；缺失日期按 0 处理，保持与原有画布顺序一致。 */
export function sortPhotos(list: PhotoItem[], order: PhotoSortOrder): PhotoItem[] {
    return [...list].sort((a, b) => {
        const at = Date.parse(a.dateTaken || '') || 0;
        const bt = Date.parse(b.dateTaken || '') || 0;
        return order === 'oldest' ? at - bt : bt - at;
    });
}
