/**
 * 灯箱的 DOM 与展示值小工具（纯展示，不持有状态）。
 */
import { thumbHashToDataURL } from 'thumbhash';
import type { PhotoItem } from '../../photos/types';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
}

export function aspectOf(photo: PhotoItem): number {
    const ratio = (Number(photo.width) || 0) / (Number(photo.height) || 1);
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 1.5;
}

export function aspectLabel(photo: PhotoItem): string {
    const ratio = aspectOf(photo);
    if (ratio > 1.7) return '16:9';
    if (ratio > 1.45) return '3:2';
    if (ratio > 1.2) return '4:3';
    if (ratio > 1.05) return '1:1';
    if (ratio > 0.85) return '4:5';
    if (ratio > 0.68) return '3:4';
    return '2:3';
}

export function dateLong(photo: PhotoItem): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(photo.dateTaken || '');
    if (!match) return '';
    const time = match[4] && match[5] ? ` · ${match[4]}:${match[5]}` : '';
    return `${match[1]}.${match[2]}.${match[3]}${time}`;
}

const thumbUrlCache = new Map<string, string>();

/** ThumbHash → 内联微图（data URL）；同一 hash 只解码一次。 */
export function thumbDataUrl(photo: PhotoItem): string {
    const hash = photo.thumbHash || '';
    if (!hash) return '';
    const cached = thumbUrlCache.get(hash);
    if (cached !== undefined) return cached;
    let url = '';
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        url = thumbHashToDataURL(bytes);
    } catch {
        url = '';
    }
    thumbUrlCache.set(hash, url);
    return url;
}

export const albumSlugOf = (photo: PhotoItem): string => photo.albumSlugs?.[0] || '';
export const commentKey = (photo: PhotoItem): string => `/photos/${albumSlugOf(photo)}/?p=${photo.id}`;
