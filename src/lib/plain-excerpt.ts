/**
 * 纯文本摘要清洗（浏览器/SSR 安全，无 Node 依赖）。
 * 与 scripts/lib/blog-sync.mjs 的 stripMarkdownPlain 规则保持一致（由单测做一致性守卫），
 * 用于前端兜底清洗缓存数据或外部数据源里残留的 Markdown / Obsidian 标记。
 */

function decodeEntities(text: string): string {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&amp;/gi, '&');
}

/** 把 Markdown / Obsidian 正文或摘要压成干净纯文本（不做截断）。 */
export function plainExcerptText(value: unknown): string {
    let text = String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

    // frontmatter / 代码围栏（含 ```gallery / ```photos 等短代码参数块）/ 注释
    text = text
        .replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '')
        .replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm, ' ')
        .replace(/^[ \t]*~~~[^\n]*\n[\s\S]*?^[ \t]*~~~[ \t]*$/gm, ' ')
        .replace(/^[ \t]*(?:```|~~~)[\s\S]*$/gm, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/%%[\s\S]*?%%/g, ' ')
        .replace(/^\[\^[^\]]+\]:.*$/gm, ' ');

    // Obsidian 嵌入、图片、wiki 链接与普通链接
    text = text
        .replace(/!\[\[[^\]]*\]\]/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => {
            if (alias && alias.trim()) return alias;
            const leaf = target.split('#')[0].split('/').filter(Boolean).pop() ?? '';
            return leaf.replace(/\.md$/i, '');
        })
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');

    // callout 标记（支持 `> [!faq]- 标题` 行首，也支持已被拍平成单行后的 `[!faq]`）
    text = text
        .replace(/^[ \t]*(?:>[ \t]*)+\[!([A-Za-z][\w-]*)\][+-]?[ \t]*(.*)$/gm, '$2')
        .replace(/\[!([A-Za-z][\w-]*)\][+-]?(?=\s|$)/g, ' ')
        .replace(/^[ \t]*(?:>[ \t]*)+/gm, '');

    // HTML 标签与实体
    text = decodeEntities(text.replace(/<[^>]+>/g, ' '));

    // 标题 / 列表 / 分隔线 / 表格结构与行内强调、代码、高亮符号
    text = text
        .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
        .replace(/^[ \t]*(?:[-+*]|\d+\.)[ \t]+/gm, '')
        .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, ' ')
        .replace(/^[ \t|:+-]+$/gm, ' ')
        .replace(/\|/g, ' ')
        .replace(/~~([\s\S]*?)~~/g, '$1')
        .replace(/==([\s\S]*?)==/g, '$1')
        .replace(/(\*\*|__)([\s\S]*?)\1/g, '$2')
        .replace(/(\*|_)([^\s*_][^*_]*?)\1/g, '$2')
        .replace(/[`~*]/g, '');

    return text.replace(/\s+/g, ' ').trim();
}

/** 压成纯文本并截断到 maxLength 字（超出补 …）。 */
export function plainExcerpt(value: unknown, maxLength = 120): string {
    const text = plainExcerptText(value);
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength).trimEnd()}…`;
}
