/**
 * 相册数据访问层（只给 /photos/ 与 /photos/[album]/ 用）。
 *
 * 刻意独立于 src/api/store.ts：文章、花园、运动页不 import 这个模块，
 * Astro 7 incremental build 在 photos.json 变化时才不会把全站依赖图一起重渲染。
 *
 * 这里再做一次公开数据兜底过滤：即使有人手改 photos.json，
 * 非 public 的相册/照片也不会进入页面。类型与 EXIF 口径分别来自
 * `src/lib/photos/types.ts` 与 `src/lib/photos/meta.ts`，与客户端共用一份。
 */
import photosJson from '../../data/photos.json';
import photoRatingsJson from '../../data/photo-ratings.json';
import { cameraOf, dateLabel, focalBucket, lensOf, yearOf } from '../../lib/photos/meta';
import type { PhotoAlbum, PhotoItem, PhotoManifest } from '../../lib/photos/types';

const manifest = photosJson as unknown as PhotoManifest;

/** 只保留明确公开的相册；缺 visibility 的旧数据按公开处理（来源侧已过滤一次）。 */
export const publicAlbums: PhotoAlbum[] = (Array.isArray(manifest.albums) ? manifest.albums : [])
    .filter((album) => album && typeof album.id === 'string' && typeof album.slug === 'string' && album.visibility !== 'private' && album.visibility !== 'owner_only')
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

/** 只保留 public 且 URL 合法的照片；未归入相册的公开照片同样保留。 */
export const publicPhotos: PhotoItem[] = (() => {
    const allowedAlbumIds = new Set(publicAlbums.map((album) => album.id));
    return (Array.isArray(manifest.photos) ? manifest.photos : []).filter(
        (photo) =>
            photo &&
            photo.visibility === 'public' &&
            Array.isArray(photo.albumIds) &&
            albumScopeAllowed(photo.albumIds, allowedAlbumIds) &&
            typeof photo.originalUrl === 'string' &&
            typeof photo.thumbUrl === 'string'
    );
})();

/**
 * 相册归属的第二道闸门：
 * - 没有相册（本来就没归类）→ 放行；
 * - 有相册时必须至少命中一个公开相册，只属于非公开相册的照片一律丢弃。
 */
export function albumScopeAllowed(albumIds: string[], allowedAlbumIds: Iterable<string>): boolean {
    if (!Array.isArray(albumIds) || albumIds.length === 0) return true;
    const allowed = allowedAlbumIds instanceof Set ? allowedAlbumIds : new Set(allowedAlbumIds);
    return albumIds.some((id) => allowed.has(id));
}

export function albumBySlug(slug: string): PhotoAlbum | undefined {
    return publicAlbums.find((album) => album.slug === slug);
}

export function photosForAlbum(album: PhotoAlbum): PhotoItem[] {
    return publicPhotos.filter((photo) => photo.albumIds.includes(album.id));
}

export function totalPhotoCount(): number {
    return publicPhotos.length;
}

export interface PhotoFilters {
    years: string[];
    cameras: string[];
}

/** 相机筛选按 `make + model` 归一；没有 EXIF 的不进入相机列表。 */
export function photoFilters(photos: PhotoItem[] = publicPhotos): PhotoFilters {
    const years = new Set<string>();
    const cameras = new Set<string>();
    for (const photo of photos) {
        const year = yearOf(photo);
        if (year) years.add(year);
        const camera = cameraOf(photo);
        if (camera) cameras.add(camera);
    }
    return {
        years: [...years].sort((a, b) => b.localeCompare(a)),
        cameras: [...cameras].sort((a, b) => a.localeCompare(b, 'zh-CN'))
    };
}

/** 兼容无 tags 的旧清单：统一返回清洗后的字符串数组。 */
export function photoTags(photo: PhotoItem): string[] {
    return Array.isArray(photo.tags) ? photo.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '') : [];
}

/** 标签频次：按出现次数降序、同频按中文排序。 */
export function tagCounts(photos: PhotoItem[] = publicPhotos): Array<{ tag: string; count: number }> {
    const counts = new Map<string, { tag: string; count: number }>();
    for (const photo of photos) {
        for (const tag of photoTags(photo)) {
            const key = tag.toLowerCase();
            const entry = counts.get(key);
            if (entry) entry.count += 1;
            else counts.set(key, { tag, count: 1 });
        }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
}

/** /photos/ 评分快照（scripts/sync-photo-ratings.mjs 生成的构建期缓存；失败不清空旧缓存）。 */
export const photoRatings: Record<string, { sum: number; count: number; avg: number }> = ((photoRatingsJson as unknown as { ratings?: Record<string, { sum: number; count: number; avg: number }> }).ratings || {});

export const photoYear = yearOf;
export const photoCamera = cameraOf;
export const photoLens = lensOf;
export const photoFocalBucket = focalBucket;
export const photoDateLabel = dateLabel;

export function photoAspectRatio(photo: PhotoItem): number {
    const width = Number(photo.width) || 0;
    const height = Number(photo.height) || 0;
    if (width > 0 && height > 0) return width / height;
    return 1.5;
}

export function exifSummary(photo: PhotoItem): string {
    const exif = photo.exif || {};
    const parts: string[] = [];
    if (exif.focalLength) parts.push(String(exif.focalLength));
    if (exif.fNumber) parts.push(`f/${exif.fNumber}`);
    if (exif.exposureTime) parts.push(String(exif.exposureTime));
    if (exif.iso) parts.push(`ISO ${exif.iso}`);
    return parts.join(' · ');
}
