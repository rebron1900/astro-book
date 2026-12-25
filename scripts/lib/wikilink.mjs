/**
 * Obsidian wiki 链接（`[[目标#锚点|别名]]`）的共享纯函数。
 *
 * 博客同步（纯 Node）与花园同步（Node + TS strip-types）都从这里取解析规则，
 * 保证两边对「什么算 wiki 链接、哪里不能改、解析不到怎么降级」的口径一致。
 *
 * 保护区域：围栏代码块（``` / ~~~）、行内代码，以及 HTML 的
 * `<pre>` / `<code>` / `<script>` / `<style>` 块与行内标签。
 * 解析不到时由调用方决定降级文本（通常是别名或目标末尾段），绝不把未发布路径漏到页面。
 */

export const WIKI_LINK_RE = /(!?)\[\[([^\]]+)\]\]/g;

/** 与 `src/lib/garden/core.ts` 的 normalizeKey 同口径：NFC、正斜杠、去 .md、折叠空白、小写。 */
export function normalizeWikiKey(raw) {
    return String(raw ?? '')
        .normalize('NFC')
        .replace(/\\/g, '/')
        .trim()
        .replace(/\.md$/i, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/** 一篇笔记的路径可被哪些写法指向（完整路径 / 去扩展名 / 文件名 / 文件夹笔记目录）。 */
export function linkKeysForPath(relPath) {
    const out = new Set();
    const push = (raw) => {
        const key = normalizeWikiKey(raw);
        if (key) out.add(key);
    };
    const normalized = String(relPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
    push(normalized);
    const noExt = normalized.replace(/\.md$/i, '');
    push(noExt);
    const segments = noExt.split('/');
    const last = segments[segments.length - 1] ?? noExt;
    push(last === 'index' && segments.length > 1 ? (segments[segments.length - 2] ?? last) : last);
    const folderPath = noExt.replace(/\/index$/i, '');
    if (folderPath !== noExt) push(folderPath);
    return [...out];
}

/** 锚点转 URL fragment：encodeURIComponent 之外再编码 `! ' ( ) *`，避免 Markdown 链接在 `)` 处截断。 */
export function encodeWikiAnchor(anchor) {
    return encodeURIComponent(String(anchor ?? '')).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** 解析 `[[...]]` 括号内原文；`anchor` 不含 `#`。 */
export function parseWikiLink(inner) {
    const raw = String(inner ?? '');
    const [targetPart, ...aliasParts] = raw.split('|');
    const hashIndex = targetPart.indexOf('#');
    const target = (hashIndex >= 0 ? targetPart.slice(0, hashIndex) : targetPart).trim();
    const anchor = hashIndex >= 0 ? targetPart.slice(hashIndex + 1).trim() : '';
    const alias = aliasParts.join('|').trim();
    const leaf = target.split('/').filter(Boolean).pop() || target;
    const label = alias || leaf.replace(/\.md$/i, '') || anchor;
    return { raw, target, anchor, alias, leaf, label, fallback: label };
}

const HTML_OPEN_RE = /<(pre|code|script|style)\b[^>]*>/i;

/** 在一行文本里找下一个受保护的内联区间（行内代码 / HTML 标签）。找不到返回 null。 */
function nextInlineProtected(text, start) {
    let best = null;
    for (let i = start; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '<') {
            const match = HTML_OPEN_RE.exec(text.slice(i));
            if (match && match.index === 0) {
                const tag = match[1].toLowerCase();
                const open = match[0];
                const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
                const rest = text.slice(i + open.length);
                const close = closeRe.exec(rest);
                const end = close ? i + open.length + close.index + close[0].length : null;
                best = { index: i, end, tag };
                break;
            }
        }
        if (ch === '`') {
            let len = 1;
            while (text[i + len] === '`') len += 1;
            // 找同长度的闭合反引号串；找不到就当普通文本继续往后看
            let search = i + len;
            let end = null;
            while (search < text.length) {
                const close = text.indexOf('`', search);
                if (close < 0) break;
                let closeLen = 1;
                while (text[close + closeLen] === '`') closeLen += 1;
                if (closeLen === len) {
                    end = close + closeLen;
                    break;
                }
                search = close + closeLen;
            }
            if (end !== null) {
                best = { index: i, end, tag: 'inline-code' };
                break;
            }
            i += len - 1;
        }
    }
    return best;
}

/**
 * 按「普通文本 / 围栏代码 / 行内代码 / HTML 保护区」切段调用 `replacer(segment, region)`。
 * region ∈ 'text' | 'fence' | 'inline-code' | 'html'
 */
export function mapWikiSegments(markdown, replacer) {
    const source = String(markdown ?? '');
    const lines = source.split('\n');
    let out = '';
    let fence = null;
    let htmlTag = null;

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const newline = index < lines.length - 1 ? '\n' : '';

        if (fence) {
            out += replacer(line + newline, 'fence');
            const close = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
            if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
            continue;
        }
        if (htmlTag) {
            const closeRe = new RegExp(`</${htmlTag}\\s*>`, 'i');
            const close = closeRe.exec(line);
            if (!close) {
                out += replacer(line + newline, 'html');
                continue;
            }
            // 只保护到闭合标签为止；闭合标签同一行的后续正文继续走行内扫描
            const closeEnd = close.index + close[0].length;
            htmlTag = null;
            let restOut = replacer(line.slice(0, closeEnd), 'html');
            let pos = closeEnd;
            while (pos < line.length) {
                const token = nextInlineProtected(line, pos);
                if (!token) {
                    restOut += replacer(line.slice(pos), 'text');
                    break;
                }
                if (token.index > pos) restOut += replacer(line.slice(pos, token.index), 'text');
                if (token.tag === 'inline-code') {
                    restOut += replacer(line.slice(token.index, token.end), 'inline-code');
                    pos = token.end;
                    continue;
                }
                if (token.end !== null) {
                    restOut += replacer(line.slice(token.index, token.end), 'html');
                    pos = token.end;
                    continue;
                }
                htmlTag = token.tag;
                restOut += replacer(line.slice(token.index), 'html');
                pos = line.length;
            }
            out += restOut + newline;
            continue;
        }

        const fenceOpen = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
        if (fenceOpen && (fenceOpen[1][0] === '~' || !fenceOpen[2].includes('`'))) {
            fence = fenceOpen[1];
            out += replacer(line + newline, 'fence');
            continue;
        }

        let pos = 0;
        let lineOut = '';
        while (pos < line.length) {
            const token = nextInlineProtected(line, pos);
            if (!token) {
                lineOut += replacer(line.slice(pos), 'text');
                break;
            }
            if (token.index > pos) lineOut += replacer(line.slice(pos, token.index), 'text');
            if (token.tag === 'inline-code') {
                lineOut += replacer(line.slice(token.index, token.end), 'inline-code');
                pos = token.end;
                continue;
            }
            if (token.end !== null) {
                lineOut += replacer(line.slice(token.index, token.end), 'html');
                pos = token.end;
                continue;
            }
            // 未在同一行闭合的 <script>/<pre>…：本行余下部分与后续行都按 HTML 保护区处理
            htmlTag = token.tag;
            lineOut += replacer(line.slice(token.index), 'html');
            pos = line.length;
        }
        out += lineOut + newline;
    }
    return out;
}

/**
 * 按区域重写 wiki 链接。
 * @param {string} markdown
 * @param {(link: ReturnType<typeof parseWikiLink>, ctx: { whole: string; embed: boolean; region: string }) => string | null | undefined} handler
 * @param {{ regions?: string[] }} [options] 默认只处理普通文本；花园同步会额外处理代码区内的真实资源链接
 */
export function replaceWikiLinks(markdown, handler, options = {}) {
    const regions = new Set(options.regions ?? ['text']);
    return mapWikiSegments(markdown, (segment, region) => {
        if (!regions.has(region)) return segment;
        return segment.replace(WIKI_LINK_RE, (whole, bang, inner) => {
            const link = parseWikiLink(inner);
            const result = handler(link, { whole, embed: bang === '!', region });
            return result === null || result === undefined ? whole : result;
        });
    });
}
