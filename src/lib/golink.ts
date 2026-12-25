/**
 * 外链跳转页（/golink）的编解码与协议白名单。
 *
 * 编译期把外部 http(s) 链接编码为 URL 安全的 base64url（UTF-8），
 * 避免标准 Base64 的 `+` 在 URLSearchParams 里被当成空格、以及中文乱码。
 * 解码同时兼容历史两种写法：
 *   - `btoa(encodeURIComponent(url))`（Links/Neodb/relitu/links/ghost.json）
 *   - `btoa(unescape(encodeURIComponent(url)))`（旧 Link.astro）
 * 只放行 http:/https:，javascript:/data: 等一律返回空串。
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/** 是否是允许跳转的 http(s) 绝对地址。 */
export function isHttpTarget(value: unknown): boolean {
    const raw = String(value ?? '').trim();
    if (!raw) return false;
    try {
        const url = new URL(raw);
        return ALLOWED_PROTOCOLS.has(url.protocol);
    } catch {
        return false;
    }
}

function utf8ToBase64Url(value: string): string {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 把目标地址编码成 golink 的 `target` 参数值（UTF-8 + base64url）。 */
export function encodeGolinkTarget(target: string): string {
    return utf8ToBase64Url(target);
}

/** 生成站内跳转页地址。调用方应先用 isHttpTarget 确认目标协议。 */
export function buildGolinkUrl(target: string): string {
    return `/golink?target=${encodeGolinkTarget(target)}`;
}

function normalizeBase64(encoded: string): string {
    // URLSearchParams 会把未转义的 '+' 解成空格，这里还原；同时兼容 base64url。
    let normalized = encoded.trim().replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
    normalized = normalized.replace(/[^A-Za-z0-9+/=]/g, '');
    const pad = normalized.length % 4;
    if (pad === 2) normalized += '==';
    else if (pad === 3) normalized += '=';
    else if (pad === 1) return '';
    return normalized;
}

function base64ToBytes(base64: string): Uint8Array | null {
    try {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
}

/**
 * 解码 golink 的 `target` 参数，非法 Base64 / 非 http(s) 协议返回空串。
 */
export function decodeGolinkTarget(encoded: string | null | undefined): string {
    if (!encoded) return '';
    const base64 = normalizeBase64(encoded);
    if (!base64) return '';
    const bytes = base64ToBytes(base64);
    if (!bytes) return '';

    let decoded = '';
    try {
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return '';
    }

    // 新格式 / 旧 UTF-8 格式：直接就是目标地址。
    if (isHttpTarget(decoded)) return decoded;

    // 旧 `btoa(encodeURIComponent(url))` 格式：再解一次百分号编码。
    if (decoded.includes('%')) {
        try {
            const percentDecoded = decodeURIComponent(decoded);
            if (isHttpTarget(percentDecoded)) return percentDecoded;
        } catch {
            // 非法百分号编码，忽略
        }
    }
    return '';
}
