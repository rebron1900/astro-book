/**
 * 相册数据访问层（只给 /photos/ 与 /photos/[album]/ 用）。
 *
 * 刻意独立于 src/api/store.ts：文章、花园、运动页不 import 这个模块，
 * Astro 7 incremental build 在 photos.json 变化时才不会把全站依赖图一起重渲染。
 *
 * 这里再做一次公开数据兜底过滤：即使有人手改 photos.json，
 * 非 public 的相册/照片也不会进入页面。
 */
import photosJson from '../../data/photos.json';

export interface PhotoExif {
    make?: string;
    model?: string;
    lens?: string;
    fNumber?: number;
    exposureTime?: string;
    iso?: number;
    focalLength?: string;
}

export interface PhotoGps {
    lat: number;
    lng: number;
}

export interface PhotoAlbum {
    id: string;
    slug: string;
    title: string;
    description?: string;
    coverPhotoId?: string | null;
    coverUrl?: string | null;
    photoCount?: number;
    sortOrder?: number;
    createdAt?: string | null;
    updatedAt?: string | null;
    /** 仅用于构建期兜底；公开清单理论上不带这个字段 */
    visibility?: string;
}

export interface PhotoColor {
    /** 主色 #rrggbb，来自 ThumbHash 平均色或真实图片取色；旧清单可缺省 */
    dominantColor?: string;
    /** 色相 0–359 */
    hue?: number;
    /** 饱和度 0–1 */
    sat?: number;
    /** 亮度 0–1 */
    light?: number;
}

export interface PhotoItem extends PhotoColor {
    id: string;
    albumIds: string[];
    albumSlugs: string[];
    title?: string;
    caption?: string;
    width: number;
    height: number;
    thumbHash?: string;
    dateTaken?: string | null;
    city?: string;
    exif?: PhotoExif;
    gps?: PhotoGps | null;
    originalUrl: string;
    thumbUrl: string;
    visibility?: string;
}

export interface PhotoManifest {
    rev: number;
    generatedAt: string;
    albums: PhotoAlbum[];
    photos: PhotoItem[];
}

const manifest = photosJson as unknown as PhotoManifest;

export const photosRev = Number.isFinite(Number(manifest.rev)) ? Number(manifest.rev) : 0;
export const photosGeneratedAt = typeof manifest.generatedAt === 'string' ? manifest.generatedAt : '';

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

const photosById = new Map(publicPhotos.map((photo) => [photo.id, photo]));

export function albumBySlug(slug: string): PhotoAlbum | undefined {
    return publicAlbums.find((album) => album.slug === slug);
}

export function photosForAlbum(album: PhotoAlbum): PhotoItem[] {
    return publicPhotos.filter((photo) => photo.albumIds.includes(album.id));
}

export function photoPagePhotos(slug?: string): PhotoItem[] {
    if (!slug) return publicPhotos;
    const album = albumBySlug(slug);
    return album ? photosForAlbum(album) : [];
}

export function photoById(id: string): PhotoItem | undefined {
    return photosById.get(id);
}

export function totalPhotoCount(): number {
    return publicPhotos.length;
}

export interface PhotoFilters {
    years: string[];
    cameras: string[];
}

function yearOf(photo: PhotoItem): string {
    const value = photo.dateTaken || '';
    const match = /^(\d{4})/.exec(value);
    return match ? match[1] : '';
}

function cameraOf(photo: PhotoItem): string {
    const exif = photo.exif || {};
    const make = String(exif.make || '').trim();
    const model = String(exif.model || '').trim();
    if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) return `${make} ${model}`;
    return model || make;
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

export function photoYear(photo: PhotoItem): string {
    return yearOf(photo);
}

export function photoCamera(photo: PhotoItem): string {
    return cameraOf(photo);
}

export function photoDateLabel(photo: PhotoItem): string {
    const value = photo.dateTaken || '';
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!match) return '';
    return `${match[1]}.${match[2]}.${match[3]}`;
}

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

export function photoLens(photo: PhotoItem): string {
    return String(photo.exif?.lens || '');
}

export function photoFocalLength(photo: PhotoItem): string {
    return String(photo.exif?.focalLength || '');
}

/** 焦段分桶：筛选面板只给几个区间，避免几十个精确毫米值把下拉撑爆。 */
export function photoFocalBucket(photo: PhotoItem): string {
    const raw = photo.exif?.focalLength;
    const match = /(\d+(?:\.\d+)?)/.exec(String(raw || ''));
    if (!match) return '';
    const mm = Number(match[1]);
    if (!Number.isFinite(mm)) return '';
    if (mm < 24) return '<24mm';
    if (mm < 35) return '24–35mm';
    if (mm < 70) return '35–70mm';
    if (mm < 135) return '70–135mm';
    return '≥135mm';
}

export function photoMonth(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})/.exec(photo.dateTaken || '');
    return match ? `${match[1]}-${match[2]}` : '';
}

/** 主色缺失时按中性灰处理，保证画布色谱与信息栏不会出现空值。 */
export function photoColor(photo: PhotoItem): { hex: string; hue: number; sat: number; light: number } {
    return {
        hex: photo.dominantColor || '#8a8f98',
        hue: Number.isFinite(photo.hue) ? Number(photo.hue) : 210,
        sat: Number.isFinite(photo.sat) ? Number(photo.sat) : 0.04,
        light: Number.isFinite(photo.light) ? Number(photo.light) : 0.55
    };
}

export function photoDimensions(photo: PhotoItem): string {
    return `${photo.width || 0} × ${photo.height || 0}`;
}

export function photoAspectLabel(photo: PhotoItem): string {
    const ratio = photoAspectRatio(photo);
    if (ratio > 1.7) return '16:9';
    if (ratio > 1.45) return '3:2';
    if (ratio > 1.2) return '4:3';
    if (ratio > 1.05) return '1:1';
    if (ratio > 0.85) return '4:5';
    if (ratio > 0.68) return '3:4';
    return '2:3';
}

export function photoDateLong(photo: PhotoItem): string {
    const value = photo.dateTaken || '';
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
    if (!match) return '';
    const time = match[4] && match[5] ? ` ${match[4]}:${match[5]}` : '';
    return `${match[1]} 年 ${match[2]} 月 ${match[3]} 日${time}`;
}
