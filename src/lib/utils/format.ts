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
