/**
 * 文章页增量构建 cacheKey：
 * 「正文内容 hash + 上下篇 slug + 所引用卡片/相册切片 hash」
 *
 * 不再把整个 ghost.json / timeline-store 的模块依赖当成缓存键：
 * 只有正文真正引用的那张卡、那个相册筛选切片变化时才重渲染。
 */
import { createHash } from 'node:crypto';
import { getCard } from './cards-index';
import { decodeHtmlAttr, findBlockTags } from './block-tags';
import { publicPhotos, photoRatings } from '../../api/stores/photos';
import { matchesPhotoFilters, sortPhotos, type PhotoFilterState } from '../photos/filter';
import type { PhotoItem } from '../photos/types';

function sha1(value: unknown): string {
    return createHash('sha1').update(typeof value === 'string' ? value : JSON.stringify(value ?? null)).digest('hex').slice(0, 20);
}

function safeJson(raw: string): any {
    try {
        return JSON.parse(decodeHtmlAttr(raw));
    } catch {
        return null;
    }
}

/** photos 短代码的 limit：只接受正整数，NaN/负数/0 一律忽略（避免异常切片）。 */
export function normalizePhotoLimit(raw: unknown): number | null {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.floor(value);
}

/** 根据 photos 短代码参数解析出图片切片（与 PhotosBlock 同一套筛选）。 */
export function resolvePhotoSlice(params: any, photos: PhotoItem[] = publicPhotos): PhotoItem[] {
    if (!params || typeof params !== 'object') return [];
    const limit = normalizePhotoLimit(params.limit);
    if (Array.isArray(params.ids) && params.ids.length) {
        const byId = new Map(photos.map((photo) => [photo.id, photo]));
        const list = params.ids.map((id: string) => byId.get(id)).filter((photo: PhotoItem | undefined): photo is PhotoItem => Boolean(photo));
        return limit ? list.slice(0, limit) : list;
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
    return limit ? sorted.slice(0, limit) : sorted;
}

/** 正文引用切片指纹：卡片 + photos 短代码 + gallery 图片。 */
export function referencedAssetsDigest(html: string): string {
    const refs: unknown[] = [];
    for (const { attrs } of findBlockTags(html, 'blog-card')) {
        if (!attrs.kind || !attrs.id) continue;
        const entry = getCard(attrs.kind, attrs.id);
        refs.push(['card', attrs.kind, attrs.id, entry ? sha1(entry) : 'missing']);
    }
    for (const { attrs } of findBlockTags(html, 'blog-photos')) {
        if (attrs['data-params'] === undefined) continue;
        const params = safeJson(attrs['data-params']);
        const slice = resolvePhotoSlice(params);
        refs.push(['photos', params, slice.map((photo) => photo.id), sha1(slice.map((photo) => [photo.id, photo.thumbUrl, photo.originalUrl, photo.width, photo.height]))]);
    }
    for (const { attrs } of findBlockTags(html, 'blog-gallery')) {
        if (attrs['data-images'] === undefined) continue;
        refs.push(['gallery', safeJson(attrs['data-images'])]);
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
    /** 影响页面输出的 frontmatter 字段（feature_image / excerpt / tags / published_at / fullwidth 等） */
    meta?: Record<string, unknown> | null;
}): string {
    // 只 hash title+html 会漏掉头图/摘要/标签/发布时间等 frontmatter 改动，导致改版后命中旧缓存；
    // 这里把 meta（按固定 key 序列化）一起纳入 hash。
    const contentHash = sha1([options.title ?? '', options.html ?? '', options.updated_at ?? '', options.meta ?? null]);
    return `${options.slug}:${contentHash}:${options.prevSlug ?? ''}:${options.nextSlug ?? ''}:${referencedAssetsDigest(options.html ?? '')}`;
}
