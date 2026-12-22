/**
 * 博客自定义块标签（<blog-card> / <blog-photos> / …）的属性解析。
 *
 * 与 scripts/lib/block-tags.mjs 同一套实现（脚本层不能 import TS，故有镜像）。
 * 属性顺序不再是契约：按属性名读值，属性重排、缺失 data-fallback 都能正确工作。
 * tests/lib/block-tags-parity.test.ts 对两边逐例对拍。
 */

export interface BlockTag {
    tag: string;
    attrs: Record<string, string>;
    index: number;
}

export interface BlockElement {
    block: string;
    attrs: Record<string, string>;
}

/** 解码 HTML 属性实体（渲染时 JSON 参数被 &quot; 转义过）。 */
export function decodeHtmlAttr(value: unknown): string {
    return String(value ?? '')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

/** 解析一个开始标签（或整段 HTML）里出现的属性，返回 name → 已解码值。 */
export function parseTagAttributes(tag: string): Record<string, string> {
    const attributes: Record<string, string> = {};
    const source = String(tag ?? '');
    ATTR_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ATTR_RE.exec(source)) !== null) {
        const name = match[1].toLowerCase();
        if (!(name in attributes)) {
            attributes[name] = decodeHtmlAttr(match[2] ?? match[3] ?? match[4] ?? '');
        }
    }
    return attributes;
}

/** 找到某类自定义块的开始标签。 */
export function findBlockTags(html: string, tagName: string): BlockTag[] {
    const name = String(tagName ?? '').replace(/[^a-zA-Z0-9-]/g, '');
    if (!name) return [];
    const re = new RegExp(`<${name}\\b[^>]*>`, 'g');
    const source = String(html ?? '');
    const found: BlockTag[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
        found.push({ tag: match[0], attrs: parseTagAttributes(match[0]), index: match.index });
    }
    return found;
}

/** 找到某类自定义块的完整块（开始标签到闭合标签）。 */
export function findBlockElements(html: string, tagName: string): BlockElement[] {
    const name = String(tagName ?? '').replace(/[^a-zA-Z0-9-]/g, '');
    if (!name) return [];
    const re = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}>`, 'g');
    const source = String(html ?? '');
    const found: BlockElement[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
        const block = match[0];
        found.push({ block, attrs: parseTagAttributes(block.slice(0, block.indexOf('>') + 1)) });
    }
    return found;
}
