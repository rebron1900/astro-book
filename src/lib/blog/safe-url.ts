/**
 * 外部 URL 的白名单校验：只放行 http(s) 与站内相对路径，
 * 拦截 javascript:、data:、vbscript: 等可执行协议（防 XSS）。
 *
 * 用于 ```embed / ```bookmark / ```video 等「数据里可能被改动」的字段：
 * 这些短代码最终来自 Markdown 正文，不能假设一定是安全地址。
 */

export function sanitizeExternalUrl(raw: unknown): string {
    const value = String(raw ?? '').trim();
    if (!value) return '';
    // 站内相对路径（排除 //host 这种协议相对地址，它要按外部地址校验）
    if (value.startsWith('/') && !value.startsWith('//')) return value;
    if (value.startsWith('#')) return value;
    const candidate = value.startsWith('//') ? `https:${value}` : value;
    try {
        const url = new URL(candidate);
        if (url.protocol === 'http:' || url.protocol === 'https:') return candidate;
    } catch {
        return '';
    }
    return '';
}

/** 是否是可安全嵌入的外部/站内地址。 */
export function isSafeExternalUrl(raw: unknown): boolean {
    return sanitizeExternalUrl(raw) !== '';
}
