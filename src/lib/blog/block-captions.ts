/**
 * 将紧跟在图片块后的 Ghost 迁移图注 `<p><em>…</em></p>` 折叠回语义化的 `<figcaption>`。
 *
 * 背景：Ghost 的 `<figure class="kg-gallery-card">…<figcaption>…</figcaption></figure>`
 * 与宽图 `<figure class="kg-image-card kg-width-wide">…</figure>` 迁成 Markdown 后，
 * 图注落成了独立的斜体段落 `<p><em>…</em></p>`（部分以 `\1.` 开头，是原有序列表的转义残留）。
 * 这里只匹配 `<em>` 且紧邻块尾的段落，绝不把正文普通段落误判为图注。
 */
import { decodeHtmlAttr } from './block-tags';

// group 4 禁止跨越相邻的 <blog-gallery>/<blog-photos> 边界：否则前一块后未紧跟图注时，会回溯吞到后一块的闭合标签，把图注错挂到前一块。
const GALLERY_WITH_CAPTION_RE = /(<blog-(gallery|photos)\b([^>]*)>)((?:(?!<\/?blog-(?:gallery|photos)\b)[\s\S])*?<\/blog-\2>)\s*<p><em>([\s\S]*?)<\/em><\/p>/g;
const WIDE_FIGURE_WITH_CAPTION_RE = /(<figure class="kg-card kg-image-card kg-width-wide">[\s\S]*?)<\/figure>\s*<p><em>([\s\S]*?)<\/em><\/p>/g;
const SINGLE_IMG_WITH_CAPTION_RE = /<p>\s*(<img\b[^>]*>)\s*<\/p>\s*<p><em>([\s\S]*?)<\/em><\/p>/g;
const CODE_WITH_CAPTION_RE = /(<pre\b[\s\S]*?<\/pre>)\s*<p><em>([\s\S]*?)<\/em><\/p>/g;

function escapeHtmlAttr(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/** 清理图注首部的 Markdown 有序列表转义残留（如 `\1. 抓到的萤火虫` → `1. 抓到的萤火虫`）。 */
export function cleanCaptionText(raw: string): string {
    return raw.trim().replace(/^\\(?=\d+)/, '');
}

/** 将紧随 `<blog-gallery>` / 宽图 `<figure>` 的 `<p><em>…</em></p>` 折叠为组件属性或 `<figcaption>`。 */
export function attachBlockCaptions(html: string): string {
    if (!html) return '';

    let out = html.replace(GALLERY_WITH_CAPTION_RE, (whole, openTag: string, _tagName: string, attrs: string, rest: string, emBody: string) => {
        if (/\bdata-caption\s*=/.test(attrs)) return whole;
        // 含内嵌标签时保守跳过，避免把带链接/代码的段落压成纯文本属性
        if (/<[^>]+>/.test(emBody)) return whole;
        const text = cleanCaptionText(decodeHtmlAttr(emBody));
        if (!text) return whole;
        const updatedOpen = `${openTag.slice(0, -1)} data-caption="${escapeHtmlAttr(text)}">`;
        return `${updatedOpen}${rest}`;
    });

    out = out.replace(WIDE_FIGURE_WITH_CAPTION_RE, (whole, figureHead: string, emBody: string) => {
        if (/<figcaption\b/i.test(figureHead)) return whole;
        const cleaned = cleanCaptionText(emBody);
        if (!cleaned) return whole;
        return `${figureHead}<figcaption>${cleaned}</figcaption></figure>`;
    });

    out = out.replace(SINGLE_IMG_WITH_CAPTION_RE, (whole, imgTag: string, emBody: string) => {
        const cleaned = cleanCaptionText(emBody);
        if (!cleaned) return whole;
        return `<figure class="kg-card kg-image-card kg-card-hascaption">${imgTag}<figcaption>${cleaned}</figcaption></figure>`;
    });

    out = out.replace(CODE_WITH_CAPTION_RE, (whole, preBlock: string, emBody: string) => {
        const cleaned = cleanCaptionText(emBody);
        if (!cleaned) return whole;
        return `<figure class="kg-card kg-code-card kg-card-hascaption">${preBlock}<figcaption>${cleaned}</figcaption></figure>`;
    });

    return out;
}
