/**
 * 浏览器内 MOV→MP4 的最小 transmux（只换容器/品牌，不重新编码）。
 *
 * 上游 Afilmory 的实现实际只把 Blob 类型改成 video/mp4；这里做一件更实在的事：
 * 把 QuickTime ftyp 的主品牌 `qt  ` 改成 `isom`，其余字节原样保留。
 * HEVC 编码是否可播仍取决于浏览器平台解码器（已接受的风险）。
 */
export function retagMovToMp4(bytes: Uint8Array): Uint8Array {
    if (bytes.length < 12) return bytes.slice();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = view.getUint32(0, false);
    const type = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (type !== 'ftyp' || size < 12 || size > bytes.length) return bytes.slice();
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    const out = bytes.slice();
    if (brand === 'qt  ') {
        out[8] = 0x69; // i
        out[9] = 0x73; // s
        out[10] = 0x6f; // o
        out[11] = 0x6d; // m
    }
    return out;
}

export function looksLikeMovUrl(url: string): boolean {
    const clean = String(url || '').split(/[?#]/)[0].toLowerCase();
    return clean.endsWith('.mov');
}

export function looksLikeHeicUrl(url: string): boolean {
    const clean = String(url || '').split(/[?#]/)[0].toLowerCase();
    return clean.endsWith('.heic') || clean.endsWith('.heif');
}
