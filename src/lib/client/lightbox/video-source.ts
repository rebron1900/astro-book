/**
 * 动态照片视频源解析（浏览器端）：Motion Photo 提取 / Live Photo transmux。
 *
 * 约束：
 * - Motion Photo 优先 HTTP Range（必须 206 且验 ftyp），失败降级为整图下载切片，
 *   最后按 MP4 盒结构裁掉尾随垃圾（三星样本的 SEFT）；
 * - Live Photo 的 mp4 直接播放；mov 在支持 quicktime 的浏览器（Safari）直放，
 *   其余浏览器取回字节只改 ftyp 品牌后以 video/mp4 Blob 播放；HEVC 解不了由 video 层优雅降级；
 * - Blob URL 统一进 LRU 缓存（上限 10），淘汰与清空时 revoke，避免泄漏。
 */
import { hasFtyp, isMotionPhotoVideo, mp4BoxEnd } from '../../photos/motion-photo';
import { looksLikeMovUrl, retagMovToMp4 } from '../../photos/video-transmux';
import type { PhotoItem } from '../../photos/types';

export interface PreparedVideo {
    url: string;
    /** 为 true 时是直接可用的远端地址，不需要 revoke */
    direct: boolean;
}

export interface PrepareVideoOptions {
    /** 流式读取进度：loaded 为已读字节，total 在响应未给出长度时为 null。 */
    onProgress?: (loaded: number, total: number | null) => void;
}

const CACHE_LIMIT = 10;
const cache = new Map<string, PreparedVideo>();

function evictIfNeeded(): void {
    while (cache.size > CACHE_LIMIT) {
        const oldestKey = cache.keys().next().value;
        if (!oldestKey) break;
        const entry = cache.get(oldestKey);
        cache.delete(oldestKey);
        if (entry && !entry.direct) {
            try {
                URL.revokeObjectURL(entry.url);
            } catch {
                // ignore
            }
        }
    }
}

function cachedBlobUrl(key: string, blob: Blob): PreparedVideo {
    const existing = cache.get(key);
    if (existing) {
        cache.delete(key);
        cache.set(key, existing);
        return existing;
    }
    const url = URL.createObjectURL(blob);
    const entry: PreparedVideo = { url, direct: false };
    cache.set(key, entry);
    evictIfNeeded();
    return entry;
}

function cachedDirect(key: string, url: string): PreparedVideo {
    const existing = cache.get(key);
    if (existing && existing.direct) return existing;
    const entry: PreparedVideo = { url, direct: true };
    cache.set(key, entry);
    evictIfNeeded();
    return entry;
}

/** 释放全部 Blob URL（灯箱销毁时调用）。 */
export function clearVideoCache(): void {
    for (const entry of cache.values()) {
        if (!entry.direct) {
            try {
                URL.revokeObjectURL(entry.url);
            } catch {
                // ignore
            }
        }
    }
    cache.clear();
}

function headerTotal(response: Response): number | null {
    const raw = Number(response.headers?.get?.('content-length') || 0);
    return Number.isFinite(raw) && raw > 0 ? raw : null;
}

async function readStreamBytes(
    response: Response,
    onProgress: ((loaded: number, total: number | null) => void) | undefined,
    totalOverride?: number
): Promise<Uint8Array> {
    const total = totalOverride ?? headerTotal(response);
    const report = (loaded: number) => {
        try {
            onProgress?.(loaded, total);
        } catch {
            // 进度回调异常不影响视频读取
        }
    };
    if (!response.body) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        report(bytes.length);
        return bytes;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    report(0);
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value?.byteLength) continue;
        chunks.push(value);
        loaded += value.byteLength;
        report(loaded);
    }
    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

async function fetchMotionRange(
    url: string,
    offset: number,
    size: number,
    onProgress?: (loaded: number, total: number | null) => void
): Promise<Uint8Array> {
    const response = await fetch(url, {
        headers: { Range: `bytes=${offset}-${offset + size - 1}` },
        mode: 'cors'
    });
    // 必须 206：200 返回的是整图，拿它当片段会错位
    if (response.status !== 206) throw new Error(`range_status_${response.status}`);
    const bytes = await readStreamBytes(response, onProgress, size);
    if (bytes.length !== size || !hasFtyp(bytes.slice(0, 32))) throw new Error('range_invalid');
    return bytes;
}

async function fetchWholeSegment(
    url: string,
    offset: number,
    size?: number,
    onProgress?: (loaded: number, total: number | null) => void
): Promise<Uint8Array> {
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error(`http_${response.status}`);
    const whole = await readStreamBytes(response, onProgress);
    const end = size ? Math.min(whole.length, offset + size) : whole.length;
    if (offset < 0 || end <= offset) throw new Error('segment_out_of_range');
    const segment = whole.slice(offset, end);
    if (!hasFtyp(segment.slice(0, 32))) throw new Error('segment_no_ftyp');
    return segment;
}

async function prepareMotion(photo: PhotoItem, options: PrepareVideoOptions): Promise<PreparedVideo> {
    const video = photo.video;
    if (!video || !isMotionPhotoVideo(video)) throw new Error('not_motion_photo');
    const key = `motion:${photo.id}:${video.offset}:${video.size ?? 'eof'}`;
    const cached = cache.get(key);
    if (cached) {
        cache.delete(key);
        cache.set(key, cached);
        return cached;
    }
    let segment: Uint8Array | null = null;
    if (typeof video.size === 'number' && video.size > 0) {
        try {
            segment = await fetchMotionRange(photo.originalUrl, video.offset, video.size, options.onProgress);
        } catch {
            segment = null;
        }
    }
    if (!segment) segment = await fetchWholeSegment(photo.originalUrl, video.offset, video.size, options.onProgress);
    // 三星样本尾部带 SEFT 垃圾：按顶层盒裁掉尾随字节
    const boxEnd = mp4BoxEnd(segment);
    const clean = boxEnd > 0 && boxEnd < segment.length ? segment.slice(0, boxEnd) : segment;
    return cachedBlobUrl(key, new Blob([clean], { type: 'video/mp4' }));
}

function browserSupportsMov(): boolean {
    if (typeof document === 'undefined') return false;
    try {
        const video = document.createElement('video');
        const can = video.canPlayType('video/quicktime');
        return can === 'probably' || can === 'maybe';
    } catch {
        return false;
    }
}

async function prepareLive(url: string, options: PrepareVideoOptions): Promise<PreparedVideo> {
    if (!looksLikeMovUrl(url) || browserSupportsMov()) return cachedDirect(`live:${url}`, url);
    const key = `live-mov:${url}`;
    const cached = cache.get(key);
    if (cached) {
        cache.delete(key);
        cache.set(key, cached);
        return cached;
    }
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error(`http_${response.status}`);
    const bytes = await readStreamBytes(response, options.onProgress);
    const mp4 = retagMovToMp4(bytes);
    return cachedBlobUrl(key, new Blob([mp4], { type: 'video/mp4' }));
}

export async function preparePhotoVideo(photo: PhotoItem, options: PrepareVideoOptions = {}): Promise<PreparedVideo> {
    const video = photo.video;
    if (!video) throw new Error('no_video');
    if (video.type === 'motion-photo') return prepareMotion(photo, options);
    if (video.type === 'live-photo') return prepareLive(video.videoUrl, options);
    throw new Error('unknown_video_type');
}
