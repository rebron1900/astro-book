/**
 * 上传图片处理：解码 → 缩略图 / ThumbHash / 哈希 / EXIF。
 *
 * 约束：
 * - 只接受 jpeg/png/webp/avif，单文件 ≤ 50MB（拖拽与 `<input accept>` 共用）；
 * - ImageBitmap 由调用方在 finally 里 close()，避免解码位图长期占内存；
 * - 上传走 XHR 以拿进度。未设置 `xhr.timeout`，故不再挂无意义的 ontimeout。
 */
import exifr from 'exifr';
import { rgbaToThumbHash } from 'thumbhash';
import { formatExposure } from './format';
import { extractXmpTags, XMP_TAG_FIELDS } from '../../../lib/photos/xmp';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const;
export const ACCEPT_ATTR = `${ALLOWED_IMAGE_TYPES.join(',')},.jpg,.jpeg,.png,.webp,.avif`;
const ALLOWED_EXT = /\.(jpe?g|png|webp|avif)$/i;

export const isAllowedImage = (file: File): boolean =>
    (ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type) || ALLOWED_EXT.test(file.name);

export interface FileRejection {
    name: string;
    reason: string;
}

/** 拆出可上传与不可上传的文件，并给出中文原因（供合并成一条提示）。 */
export function classifyFiles(files: File[]): { accepted: File[]; rejected: FileRejection[] } {
    const accepted: File[] = [];
    const rejected: FileRejection[] = [];
    for (const file of files) {
        if (!isAllowedImage(file)) {
            rejected.push({ name: file.name, reason: '格式不支持（仅 JPG / PNG / WebP / AVIF）' });
        } else if (file.size > MAX_UPLOAD_BYTES) {
            rejected.push({ name: file.name, reason: '超过 50MB' });
        } else {
            accepted.push(file);
        }
    }
    return { accepted, rejected };
}

export async function bitmapOf(file: File): Promise<ImageBitmap> {
    try {
        return await createImageBitmap(file);
    } catch {
        throw new Error('浏览器无法解码这张图；HEIC 请先转成 JPG/PNG/WebP 再上传');
    }
}

async function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
    return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (blob) resolve(blob);
                else reject(new Error('缩略图生成失败'));
            },
            type,
            quality
        );
    });
}

export async function makeThumb(bitmap: ImageBitmap): Promise<{ blob: Blob; contentType: string }> {
    const scale = Math.min(1, 600 / Math.max(bitmap.width, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 2D');
    ctx.drawImage(bitmap, 0, 0, width, height);
    let blob = await canvasBlob(canvas, 'image/webp', 0.82);
    let contentType = blob.type || 'image/webp';
    if (contentType !== 'image/webp' && contentType !== 'image/jpeg') {
        blob = await canvasBlob(canvas, 'image/jpeg', 0.85);
        contentType = blob.type || 'image/jpeg';
    }
    return { blob, contentType };
}

function toBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

export async function thumbHashOf(bitmap: ImageBitmap): Promise<string> {
    const scale = Math.min(1, 100 / Math.max(bitmap.width, bitmap.height, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    return toBase64(rgbaToThumbHash(width, height, data));
}

export async function sha256Hex(file: File): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface ExifResult {
    exif: Record<string, unknown>;
    gps: { lat: number; lng: number } | null;
    dateTaken: string | null;
    /** XMP 关键词（Subject/Keywords/WeightedFlatSubject/HierarchicalSubject），供提交时兜底 */
    tags: string[];
}

export async function readExif(file: File): Promise<ExifResult> {
    try {
        const raw = (await exifr.parse(file, {
            pick: [
                'Make',
                'Model',
                'LensModel',
                'Lens',
                'FNumber',
                'ExposureTime',
                'ISO',
                'FocalLength',
                'DateTimeOriginal',
                'CreateDate',
                'latitude',
                'longitude',
                ...XMP_TAG_FIELDS
            ],
            xmp: true,
            gps: true,
            translateValues: true
        })) as Record<string, unknown> | undefined;
        if (!raw) return { exif: {}, gps: null, dateTaken: null, tags: [] };
        const exif: Record<string, unknown> = {
            make: typeof raw.Make === 'string' ? raw.Make.trim() : '',
            model: typeof raw.Model === 'string' ? raw.Model.trim() : '',
            lens: typeof raw.LensModel === 'string' ? raw.LensModel : typeof raw.Lens === 'string' ? raw.Lens : '',
            fNumber: Number(raw.FNumber) || undefined,
            exposureTime: formatExposure(raw.ExposureTime),
            iso: Number(raw.ISO) || undefined,
            focalLength: Number(raw.FocalLength) ? `${Math.round(Number(raw.FocalLength))}mm` : ''
        };
        const lat = Number(raw.latitude);
        const lng = Number(raw.longitude);
        const gps = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
        const taken = raw.DateTimeOriginal || raw.CreateDate;
        const date = taken ? new Date(taken as string | number | Date) : null;
        const dateTaken = date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
        return { exif, gps, dateTaken, tags: extractXmpTags(raw) };
    } catch {
        return { exif: {}, gps: null, dateTaken: null, tags: [] };
    }
}

/** R2 直传（XHR 以显示进度）。 */
export function putWithProgress(
    url: string,
    headers: Record<string, string>,
    blob: Blob,
    onProgress: (ratio: number) => void
): Promise<void> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
        };
        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error('原图上传失败，请检查网络后重试'));
        };
        xhr.onerror = () => reject(new Error('原图上传失败，请检查网络后重试'));
        xhr.send(blob);
    });
}
