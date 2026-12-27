/**
 * 沉浸灯箱原图 Blob URL 的 LRU 缓存（上限 8 条）与相邻缩略图预取。
 */
import type { PhotoItem } from '../../photos/types';

const originalBlobCache = new Map<string, string>();

export function cacheOriginalUrl(id: string, url: string): void {
    if (originalBlobCache.has(id)) {
        originalBlobCache.delete(id);
    }
    originalBlobCache.set(id, url);
    if (originalBlobCache.size > 8) {
        const oldestKey = originalBlobCache.keys().next().value;
        if (oldestKey) {
            const oldestUrl = originalBlobCache.get(oldestKey);
            if (oldestUrl) URL.revokeObjectURL(oldestUrl);
            originalBlobCache.delete(oldestKey);
        }
    }
}

export function getCachedOriginal(id: string): string {
    return originalBlobCache.get(id) || '';
}

export function clearOriginalCache(): void {
    for (const url of originalBlobCache.values()) {
        try {
            URL.revokeObjectURL(url);
        } catch {
            // 合成测试环境未实现 revokeObjectURL 时忽略
        }
    }
    originalBlobCache.clear();
}

const prefetched = new Map<string, HTMLImageElement>();

/** 只预取相邻照片的缩略图（最多缓存 12 条引用），不为每张平白下载原图。 */
export function prefetchThumbNeighbors(photos: PhotoItem[], index: number): void {
    for (const offset of [1, -1]) {
        const neighbor = photos[index + offset];
        if (!neighbor || prefetched.has(neighbor.id)) continue;
        const url = neighbor.thumbUrl || neighbor.originalUrl;
        if (!url) continue;
        const img = new Image();
        img.decoding = 'async';
        img.loading = 'lazy';
        img.src = url;
        void img.decode?.().catch(() => {});
        prefetched.set(neighbor.id, img);
        if (prefetched.size > 12) {
            const oldest = prefetched.keys().next().value;
            if (oldest) prefetched.delete(oldest);
        }
    }
}
