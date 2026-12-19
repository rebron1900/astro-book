/**
 * 盘古之白：中英文 / 数字之间补空格。
 *
 * 只处理可见文本，不碰标签、属性、URL、实体；代码块与行内代码跳过。
 * pangu 官方库只在构建期调用，不进入浏览器端 chunk。
 */
import pangu from 'pangu';

const EXCLUDED_TAGS = new Set(['pre', 'code', 'script', 'style', 'svg', 'kbd', 'textarea']);
const VOID_TAGS = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr'
]);

const ENTITY_RE = /&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g;

/** 纯文本补盘古之白；空串 / 纯空白原样返回。pangu 的结果幂等。 */
export function spaceText(text: string): string {
    if (!text || !/\S/.test(text)) return text;
    return pangu.spaceText(text);
}

/** 按实体切开：实体原样保留，不参与空格插入。 */
function spaceTextWithEntities(text: string): string {
    if (!text || !/\S/.test(text)) return text;
    let out = '';
    let last = 0;
    ENTITY_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ENTITY_RE.exec(text))) {
        if (match.index > last) out += spaceText(text.slice(last, match.index));
        out += match[0];
        last = match.index + match[0].length;
    }
    if (last < text.length) out += spaceText(text.slice(last));
    return out;
}

/**
 * 文本节点：跳过行内代码（反引号包裹）与围栏代码块。
 * 围栏状态由调用方跨节点传入，因为 memo 原始内容里代码块可能被 `<br>` 拆开。
 */
function spaceTextNode(text: string, fence: { open: boolean }): string {
    if (!text || !/\S/.test(text)) return text;
    const lines = text.split('\n');
    const out: string[] = [];
    for (const line of lines) {
        if (/^\s*(```|~~~)/.test(line)) {
            fence.open = !fence.open;
            out.push(line);
            continue;
        }
        if (fence.open) {
            out.push(line);
            continue;
        }
        // 行内反引号代码原样保留
        const parts = line.split(/(`[^`]*`)/g);
        out.push(parts.map((part, index) => (index % 2 === 1 ? part : spaceTextWithEntities(part))).join(''));
    }
    return out.join('\n');
}

function findTagEnd(html: string, start: number): number {
    let quote = '';
    for (let i = start + 1; i < html.length; i += 1) {
        const char = html[i];
        if (quote) {
            if (char === quote) quote = '';
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === '>') return i;
    }
    return -1;
}

/**
 * 给 HTML 里的文本节点补盘古之白。
 * 标签、属性、注释、实体原样复制；`pre/code/script/style/svg/kbd/textarea` 整段跳过。
 */
export function spaceHtml(html: string): string {
    if (!html) return html;
    if (!html.includes('<')) return spaceTextNode(html, { open: false });

    let out = '';
    let i = 0;
    const fence = { open: false };
    while (i < html.length) {
        const lt = html.indexOf('<', i);
        if (lt === -1) {
            out += spaceTextNode(html.slice(i), fence);
            break;
        }
        if (lt > i) out += spaceTextNode(html.slice(i, lt), fence);

        // 文本里的裸 `<` 不是标签起始，按普通文本处理
        if (!/^<\s*[a-zA-Z!/?]/.test(html.slice(lt, lt + 4))) {
            out += '<';
            i = lt + 1;
            continue;
        }

        if (html.startsWith('<!--', lt)) {
            const end = html.indexOf('-->', lt + 4);
            const stop = end === -1 ? html.length : end + 3;
            out += html.slice(lt, stop);
            i = stop;
            continue;
        }

        const tagEnd = findTagEnd(html, lt);
        if (tagEnd === -1) {
            out += spaceTextNode(html.slice(lt), fence);
            break;
        }
        const tag = html.slice(lt, tagEnd + 1);
        out += tag;
        const match = /^<\s*(\/?)\s*([a-zA-Z][\w:-]*)/.exec(tag);
        if (match && !match[1]) {
            const name = match[2].toLowerCase();
            const selfClosing = /\/\s*>$/.test(tag) || VOID_TAGS.has(name);
            if (EXCLUDED_TAGS.has(name) && !selfClosing) {
                const closeRe = new RegExp(`</\\s*${name}\\s*>`, 'i');
                const rest = html.slice(tagEnd + 1);
                const close = closeRe.exec(rest);
                if (!close) {
                    out += rest;
                    break;
                }
                const stop = tagEnd + 1 + close.index + close[0].length;
                out += html.slice(tagEnd + 1, stop);
                i = stop;
                continue;
            }
        }
        i = tagEnd + 1;
    }
    return out;
}
