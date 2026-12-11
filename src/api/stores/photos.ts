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

export interface PhotoItem {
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

const albumIds = new Set(publicAlbums.map((album) => album.id));

/** 只保留 public 且至少属于一个公开相册的照片。 */
export const publicPhotos: PhotoItem[] = (Array.isArray(manifest.photos) ? manifest.photos : []).filter(
    (photo) =>
        photo &&
        photo.visibility === 'public' &&
        Array.isArray(photo.albumIds) &&
        photo.albumIds.some((id) => albumIds.has(id)) &&
        typeof photo.originalUrl === 'string' &&
        typeof photo.thumbUrl === 'string'
);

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
