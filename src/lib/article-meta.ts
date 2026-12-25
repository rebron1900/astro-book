/**
 * 文章详情页右栏用的基础元信息：阅读时长与发布日期。
 * 只做纯字符串计算，不依赖 DOM，方便构建期预渲染与单测。
 */

/** 中文按字、英文/数字按词计，260 单位/分钟（与 v5 草稿里 4 min 的估算对齐）。 */
const UNITS_PER_MINUTE = 260;

export function estimateReadingMinutes(html: string | null | undefined): number {
    if (!html) return 0;

    const text = html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&(?:[a-z][a-z0-9]+|#\d+|#x[0-9a-f]+);/gi, ' ');

    const cjkCount = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0;
    const wordCount = text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g)?.length ?? 0;
    const units = cjkCount + wordCount;

    if (!units) return 0;
    return Math.max(1, Math.round(units / UNITS_PER_MINUTE));
}

/** 取 `YYYY-MM-DD`（按传入 ISO 字符串本身的日期部分，不做时区换算）。 */
export function formatArticleDate(iso: string | null | undefined): string {
    const matched = /^(\d{4}-\d{2}-\d{2})/.exec(iso ?? '');
    return matched ? matched[1] : '';
}
