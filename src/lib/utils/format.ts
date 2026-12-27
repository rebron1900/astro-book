/**
 * 轻量零依赖基础格式化与转义工具（服务端与客户端共用）。
 */

const HTML_ESCAPES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
};

/** 两位补零（如 `5` → `"05"`）。 */
export function pad2(value: number): string {
    return String(value).padStart(2, '0');
}

/** 将数值钳制在 `[min, max]` 区间内。 */
export function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

/** 转义任意值，安全用于 HTML 文本与属性上下文（含单引号 `&#39;`）。 */
export function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/** 转义 HTML 属性值（与 `escapeHtml` 同源，覆盖 `& < > " '`）。 */
export function escapeHtmlAttr(value: unknown): string {
    return escapeHtml(value);
}

/** 解码常见命名与数字 HTML 实体（最后解 `&amp;`，防止双重反转义）。 */
export function decodeHtmlEntities(value: unknown): string {
    return String(value ?? '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
            const num = parseInt(hex, 16);
            return Number.isFinite(num) && num > 0 && num <= 0x10ffff ? String.fromCodePoint(num) : '';
        })
        .replace(/&#(\d+);/g, (_, code: string) => {
            const num = Number(code);
            return Number.isFinite(num) && num > 0 && num <= 0x10ffff ? String.fromCodePoint(num) : '';
        })
        .replace(/&amp;/gi, '&');
}
