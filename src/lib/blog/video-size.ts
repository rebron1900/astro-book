/**
 * ```video 的尺寸解析：属性里的 width/height 只有「正整数」才算有效。
 * Ghost 导出里常见 width="100%"（甚至空值），旧实现 `Number('100%')` 会得到 NaN，
 * 直接写进 HTML 属性就是 width="NaN"，浏览器按默认 300×150 渲染，竖屏视频被压扁。
 */
export interface VideoSize {
    width: number;
    height: number;
    orientation: 'portrait' | 'landscape' | 'square';
}

/** 解析单个像素尺寸：只接受有限正数；`100%`、`auto`、空字符串一律视为无效。 */
export function parsePixelSize(raw: string | undefined | null): number | undefined {
    if (raw === undefined || raw === null) return undefined;
    const text = String(raw).trim();
    if (!text || !/^\d+(?:\.\d+)?$/.test(text)) return undefined;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0) return undefined;
    return Math.round(value);
}

/** 成对解析宽高：两者都有效才返回；方向只在有尺寸时才判定。 */
export function parseVideoSize(rawWidth: string | undefined | null, rawHeight: string | undefined | null): VideoSize | undefined {
    const width = parsePixelSize(rawWidth);
    const height = parsePixelSize(rawHeight);
    if (!width || !height) return undefined;
    const orientation = height > width ? 'portrait' : width > height ? 'landscape' : 'square';
    return { width, height, orientation };
}
