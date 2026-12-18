/**
 * HEIC/HEIF 浏览器端解码封装（heic-to 动态加载，不把 wasm 打进首屏包）。
 *
 * 上传时用它生成缩略图/ThumbHash（原图仍原样存 HEIC）；展示时按需把 HEIC
 * 转成 JPEG 再交给 <img>。失败一律抛错，由调用方给友好提示或静图降级。
 */

export function isHeicName(name: string): boolean {
    return /\.(heic|heif)$/i.test(String(name || '').split(/[?#]/)[0]);
}

export function isHeicFileLike(file: { name?: string; type?: string }): boolean {
    const type = String(file.type || '').toLowerCase();
    if (type === 'image/heic' || type === 'image/heif' || type === 'image/heic-sequence' || type === 'image/heif-sequence') return true;
    return isHeicName(file.name || '');
}

export function isHeicUrl(url: string): boolean {
    const clean = String(url || '').split(/[?#]/)[0].toLowerCase();
    return clean.endsWith('.heic') || clean.endsWith('.heif');
}

/** 把 HEIC Blob 转成 JPEG Blob（按需加载 heic-to）。 */
export async function convertHeicBlob(blob: Blob): Promise<Blob> {
    const { heicTo } = await import('heic-to');
    return await heicTo({ blob, type: 'image/jpeg', quality: 0.92 });
}
