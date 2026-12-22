/**
 * blog-* 自定义块的属性解析（组件与测试共用同一套实现）。
 *
 * astro-remote/ultrahtml 不会解码属性实体：组件拿到的 `data-images` / `data-params` /
 * `data-fields` 仍是 `&quot;`、`&amp;`、`&#x3D;` 形态。这里统一「先解码一次，再 JSON.parse」，
 * 解析失败直接抛出可读错误（构建期 fail-closed，不静默渲染空块）。
 */
import { decodeHtmlAttr } from './block-tags';

export interface GalleryImage {
    src: string;
    alt?: string;
}

function snippet(raw: unknown, max = 160): string {
    const text = decodeHtmlAttr(raw);
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

function parseJsonAttr(raw: unknown, label: string): unknown {
    const text = decodeHtmlAttr(raw).trim();
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new Error(`${label} 不是合法 JSON：${(error as Error).message}（原文：${snippet(raw)}）`);
    }
}

/** 按属性名解码一组标量属性（kind / id / src / title / …）。 */
export function decodeAttrs<T extends string>(props: Record<string, unknown> | undefined, keys: readonly T[]): Record<T, string> {
    const out = {} as Record<T, string>;
    for (const key of keys) out[key] = decodeHtmlAttr(props?.[key]);
    return out;
}

function parseJsonObject(raw: unknown, label: string): Record<string, any> {
    const parsed = parseJsonAttr(raw, label);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        if (parsed === null) return {};
        throw new Error(`${label} 应为 JSON 对象（原文：${snippet(raw)}）`);
    }
    return parsed as Record<string, any>;
}

/** ```gallery 的 data-images。 */
export function parseGalleryImages(raw: unknown): GalleryImage[] {
    const parsed = parseJsonAttr(raw, 'gallery 块 data-images');
    if (parsed === null) return [];
    if (!Array.isArray(parsed)) throw new Error(`gallery 块 data-images 应为 JSON 数组（原文：${snippet(raw)}）`);
    const images: GalleryImage[] = [];
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const src = String((item as GalleryImage).src ?? '').trim();
        if (!src) continue;
        const alt = (item as GalleryImage).alt;
        images.push(alt ? { src, alt: String(alt) } : { src });
    }
    return images;
}

/** ```photos 的 data-params。 */
export function parsePhotosParams(raw: unknown): Record<string, any> {
    return parseJsonObject(raw, 'photos 块 data-params');
}

/** ```bookmark 的 data-fields。 */
export function parseBookmarkFields(raw: unknown): Record<string, string> {
    return parseJsonObject(raw, 'bookmark 块 data-fields') as Record<string, string>;
}
