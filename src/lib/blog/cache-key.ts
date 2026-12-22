/**
 * 文章页增量构建 cacheKey：
 * 「正文内容 hash + 上下篇 slug + 所引用卡片/相册切片 hash」
 *
 * 不再把整个 ghost.json / timeline-store 的模块依赖当成缓存键：
 * 只有正文真正引用的那张卡、那个相册筛选切片变化时才重渲染。
 */
import { createHash } from 'node:crypto';
import { getCard } from './cards-index';
import { publicPhotos, photoRatings } from '../../api/stores/photos';
import { matchesPhotoFilters, sortPhotos, type PhotoFilterState } from '../photos/filter';
import type { PhotoItem } from '../photos/types';

function sha1(value: unknown): string {
    return createHash('sha1').update(typeof value === 'string' ? value : JSON.stringify(value ?? null)).digest('hex').slice(0, 20);
}

function decodeAttr(raw: string): string {
    return String(raw ?? '')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function safeJson(raw: string): any {
    try {
        return JSON.parse(decodeAttr(raw));
    } catch {
        return null;
    }
}

/** 根据 photos 短代码参数解析出图片切片（与 PhotosBlock 同一套筛选）。 */
export function resolvePhotoSlice(params: any, photos: PhotoItem[] = publicPhotos): PhotoItem[] {
    if (!params || typeof params !== 'object') return [];
    if (Array.isArray(params.ids) && params.ids.length) {
        const byId = new Map(photos.map((photo) => [photo.id, photo]));
        const list = params.ids.map((id: string) => byId.get(id)).filter((photo: PhotoItem | undefined): photo is PhotoItem => Boolean(photo));
        return params.limit ? list.slice(0, Number(params.limit)) : list;
    }
    const filters: PhotoFilterState = {
        search: String(params.search ?? ''),
        album: String(params.album ?? ''),
        year: String(params.year ?? ''),
        camera: String(params.camera ?? ''),
        lens: String(params.lens ?? ''),
        focal: String(params.focal ?? ''),
        rating: String(params.rating ?? ''),
        tags: Array.isArray(params.tags) ? params.tags.map(String) : [],
        tagMode: params.tagMode === 'and' ? 'and' : 'or'
    };
    const filtered = photos.filter((photo) => matchesPhotoFilters(photo, filters, photoRatings));
    const sorted = sortPhotos(filtered, params.sort === 'oldest' ? 'oldest' : 'newest');
    return params.limit ? sorted.slice(0, Number(params.limit)) : sorted;
}

/** 正文引用切片指纹：卡片 + photos 短代码 + gallery 图片。 */
export function referencedAssetsDigest(html: string): string {
    const refs: unknown[] = [];
    for (const match of String(html || '').matchAll(/<blog-card\b[^>]*kind="([^"]+)"[^>]*id="([^"]+)"/g)) {
        const entry = getCard(match[1], match[2]);
        refs.push(['card', match[1], match[2], entry ? sha1(entry) : 'missing']);
    }
    for (const match of String(html || '').matchAll(/<blog-photos\b[^>]*data-params="([^"]*)"/g)) {
        const params = safeJson(match[1]);
        const slice = resolvePhotoSlice(params);
        refs.push(['photos', params, slice.map((photo) => photo.id), sha1(slice.map((photo) => [photo.id, photo.thumbUrl, photo.originalUrl, photo.width, photo.height]))]);
    }
    for (const match of String(html || '').matchAll(/<blog-gallery\b[^>]*data-images="([^"]*)"/g)) {
        refs.push(['gallery', safeJson(match[1])]);
    }
    return sha1(refs);
}

/** 文章页 cacheKey。 */
export function articleCacheKey(options: {
    slug: string;
    html: string;
    title?: string;
    updated_at?: string | null;
    prevSlug?: string | null;
    nextSlug?: string | null;
}): string {
    const contentHash = sha1([options.title ?? '', options.html ?? '']);
    return `${options.slug}:${contentHash}:${options.prevSlug ?? ''}:${options.nextSlug ?? ''}:${referencedAssetsDigest(options.html ?? '')}`;
}
