/**
 * 分享图字体与照片素材加载（CORS fetch → blob，HEIC 转 JPEG，返回 blob URL 清理函数）。
 */
import type { PhotoItem } from '../../../photos/types';
import { convertHeicBlob, isHeicUrl } from '../../heic';

let shareFontPromise: Promise<void> | null = null;

/** 按需加载分享图用的品牌字体（SmileySans），失败时静默退回系统字体。 */
export function loadShareFont(): Promise<void> {
    if (shareFontPromise) return shareFontPromise;
    shareFontPromise = (async () => {
        if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
        try {
            const face = new FontFace('ShareSmiley', 'url(/SmileySans.ttf)');
            await face.load();
            document.fonts.add(face);
            document.fonts.addEventListener?.('loadingdone', () => {});
        } catch {
            shareFontPromise = null;
        }
    })();
    return shareFontPromise;
}

export interface ShareImageAsset {
    image: CanvasImageSource;
    width: number;
    height: number;
    cleanup: () => void;
}

async function decodeBlobToImage(blob: Blob): Promise<{ img: HTMLImageElement; url: string }> {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
        await img.decode();
    } catch {
        // 某些浏览器 decode 失败但图片仍可用；onerror 会在 naturalWidth=0 时暴露
    }
    if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(url);
        throw new Error('image decode failed');
    }
    return { img, url };
}

/**
 * 取分享图用的照片：优先原图（CORS fetch → blob，HEIC 先转 JPEG），失败退回缩略图。
 * 返回的 cleanup 负责释放 blob URL。
 */
export async function loadShareImage(photo: PhotoItem): Promise<ShareImageAsset> {
    const candidates = [photo.originalUrl, photo.thumbUrl].filter((url, idx, arr): url is string => Boolean(url) && arr.indexOf(url) === idx);
    let lastError: unknown = null;
    for (const url of candidates) {
        try {
            const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            let blob = await res.blob();
            if (isHeicUrl(url) || /image\/hei[cf]/i.test(blob.type)) {
                blob = await convertHeicBlob(blob);
            }
            const { img, url: objectUrl } = await decodeBlobToImage(blob);
            const width = img.naturalWidth || Number(photo.width) || 3;
            const height = img.naturalHeight || Number(photo.height) || 2;
            return {
                image: img,
                width,
                height,
                cleanup: () => URL.revokeObjectURL(objectUrl)
            };
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError instanceof Error ? lastError : new Error('share image load failed');
}
