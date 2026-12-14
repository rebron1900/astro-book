/**
 * base64 ThumbHash → 原始字节；解码失败返回 null，调用方保留纯色占位。
 */
export function decodeThumbHash(hash?: string): Uint8Array | null {
    if (!hash) return null;
    try {
        const binary = atob(hash);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
}
