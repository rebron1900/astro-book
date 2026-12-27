/**
 * Obsidian Markdown 渲染、短代码解析（gallery/photos/card/bookmark/embed/video）、Callout 与摘要提取。
 */
import yaml from 'js-yaml';
import { marked } from 'marked';
import { encodeWikiAnchor, replaceWikiLinks } from '../wikilink.mjs';
import { normalizeStringList } from './frontmatter.mjs';

export const SHORTCODE_LANGS = new Set(['gallery', 'photos', 'card', 'bookmark', 'embed', 'video']);
export const CARD_KINDS = new Set(['post', 'memo', 'neodb', 'strava', 'reading', 'media', 'health', 'music']);

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
    return escapeHtml(value);
}

/** 解码标题内文本的常见 HTML 实体，用于生成锚点 id。 */
function decodeHeadingText(value) {
    return String(value ?? '')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

/**
 * 标题文本 → 与 Ghost 一致的锚点 id：
 * 小写、去掉 ASCII 标点（保留 - _）、空白折叠为 -、整段 encodeURIComponent。
 */
export function headingSlug(value) {
    const text = decodeHeadingText(value)
        .toLowerCase()
        .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
    return text ? encodeURIComponent(text) : '';
}

/** 给渲染后的 h1–h6 补 id（已有 id 的保留），重复标题按 Ghost 规则追加 -1 / -2。 */
function assignHeadingIds(html) {
    const used = new Set();
    const headingRe = /<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/gi;
    return String(html ?? '').replace(headingRe, (match, level, attrs, inner) => {
        const idMatch = String(attrs).match(/\bid\s*=\s*("([^"]*)"|'([^']*)')/i);
        if (idMatch) {
            const existing = idMatch[2] ?? idMatch[3] ?? '';
            if (existing) used.add(existing);
            return match;
        }
        const base = headingSlug(inner);
        if (!base) return match;
        let id = base;
        let n = 1;
        while (used.has(id)) id = `${base}-${n++}`;
        used.add(id);
        return `<h${level}${attrs} id="${id}">${inner}</h${level}>`;
    });
}

function parseKvBlock(body, lang) {
    const trimmed = String(body ?? '').trim();
    if (!trimmed) return {};
    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        } catch {
            /* fall through to YAML */
        }
    }
    try {
        const parsed = yaml.load(trimmed, { schema: yaml.JSON_SCHEMA });
        if (parsed === null || parsed === undefined) return {};
        if (typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        if (typeof parsed === 'string') return { src: parsed, url: parsed };
    } catch {
        const lines = trimmed.split(/\r?\n/);
        const simple = {};
        let matched = 0;
        let lastKey = '';
        for (const line of lines) {
            const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
            if (kv) {
                lastKey = kv[1];
                simple[lastKey] = kv[2].trim();
                matched += 1;
            } else if (lastKey && /^\s+\S/.test(line)) {
                simple[lastKey] = `${simple[lastKey]}\n${line.trim()}`;
            }
        }
        if (matched > 0) return simple;
        throw new Error(`短代码 \`\`\`${lang} 参数解析失败（YAML/按行解析均失败）`);
    }
    return {};
}

function normalizePhotosParams(raw) {
    const params = {};
    const stringKeys = ['search', 'album', 'year', 'camera', 'lens', 'focal', 'rating', 'sort'];
    for (const key of stringKeys) {
        if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') params[key] = String(raw[key]).trim();
    }
    if (params.sort && !['newest', 'oldest'].includes(params.sort)) {
        throw new Error(`photos 短代码 sort 只支持 newest|oldest（收到 ${params.sort}）`);
    }
    const tags = normalizeStringList(raw.tags);
    if (tags.length) params.tags = tags;
    if (raw.tagMode !== undefined) {
        const mode = String(raw.tagMode).trim().toLowerCase();
        if (!['or', 'and'].includes(mode)) throw new Error(`photos 短代码 tagMode 只支持 or|and（收到 ${raw.tagMode}）`);
        params.tagMode = mode;
    }
    if (raw.limit !== undefined && raw.limit !== null && raw.limit !== '') {
        const limit = Number(raw.limit);
        if (!Number.isInteger(limit) || limit <= 0 || limit > 500) {
            throw new Error(`photos 短代码 limit 必须是 1..500 的整数（收到 ${raw.limit}）`);
        }
        params.limit = limit;
    }
    const ids = normalizeStringList(raw.ids);
    if (ids.length) params.ids = ids;
    if (raw.caption !== undefined && raw.caption !== null) {
        const caption = String(raw.caption).replace(/\s+/g, ' ').trim();
        if (caption) {
            if (caption.length > 500) throw new Error('photos 短代码 caption 长度不能超过 500 字');
            params.caption = caption;
        }
    }
    return params;
}

function renderShortcode(lang, body) {
    switch (lang) {
        case 'gallery': {
            const images = [];
            for (const line of String(body ?? '').split(/\r?\n/)) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                const [srcPart, ...altParts] = trimmed.split('|');
                const src = srcPart.trim();
                if (!src) continue;
                const alt = altParts.join('|').trim();
                images.push({ src, alt });
            }
            if (!images.length) throw new Error('gallery 短代码为空');
            return `<blog-gallery data-images="${escapeAttr(JSON.stringify(images))}"></blog-gallery>`;
        }
        case 'photos': {
            const params = normalizePhotosParams(parseKvBlock(body, 'photos'));
            if (params.ids && params.ids.length) {
                const locked = { ids: params.ids };
                if (params.limit) locked.limit = params.limit;
                if (params.caption) locked.caption = params.caption;
                return `<blog-photos data-params="${escapeAttr(JSON.stringify(locked))}"></blog-photos>`;
            }
            return `<blog-photos data-params="${escapeAttr(JSON.stringify(params))}"></blog-photos>`;
        }
        case 'card': {
            const raw = parseKvBlock(body, 'card');
            const kind = String(raw.kind ?? '').trim().toLowerCase();
            const id = String(raw.id ?? '').trim();
            if (!CARD_KINDS.has(kind)) throw new Error(`card 短代码 kind 必须是 ${[...CARD_KINDS].join('/')}（收到 ${raw.kind}）`);
            if (!id) throw new Error('card 短代码缺少 id');
            const fallback = raw.fallback !== undefined ? String(raw.fallback) : '';
            return `<blog-card kind="${escapeAttr(kind)}" id="${escapeAttr(id)}" data-fallback="${escapeAttr(fallback)}"></blog-card>`;
        }
        case 'bookmark': {
            const raw = parseKvBlock(body, 'bookmark');
            return `<blog-bookmark data-fields="${escapeAttr(JSON.stringify(raw))}"></blog-bookmark>`;
        }
        case 'embed': {
            const raw = parseKvBlock(body, 'embed');
            const src = String(raw.src ?? raw.url ?? '').trim();
            if (!src) throw new Error('embed 短代码缺少 src');
            const title = raw.title ? String(raw.title) : '';
            return `<blog-embed src="${escapeAttr(src)}" title="${escapeAttr(title)}"></blog-embed>`;
        }
        case 'video': {
            const raw = parseKvBlock(body, 'video');
            const src = String(raw.src ?? raw.url ?? '').trim();
            if (!src) throw new Error('video 短代码缺少 src');
            const attrs = [['src', src]];
            for (const key of ['poster', 'width', 'height']) {
                if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') attrs.push([key, String(raw[key])]);
            }
            return `<blog-video ${attrs.map(([key, value]) => `${key}="${escapeAttr(value)}"`).join(' ')}></blog-video>`;
        }
        default:
            return '';
    }
}

const CALLOUT_TYPE_ALIASES = {
    note: 'note', abstract: 'note', summary: 'note', tldr: 'note',
    info: 'info', todo: 'info',
    tip: 'tip', hint: 'tip', important: 'tip',
    success: 'success', check: 'success', done: 'success',
    question: 'question', help: 'question', faq: 'question',
    warning: 'warning', caution: 'warning', attention: 'warning',
    failure: 'failure', fail: 'failure', missing: 'failure',
    danger: 'danger', error: 'danger',
    bug: 'bug', example: 'example', quote: 'quote', cite: 'quote'
};

let calloutSeq = 0;

function extractBlocks(lines, placeholderPrefix, out) {
    const result = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const fence = line.match(/^```([A-Za-z0-9_-]+)\s*$/);
        if (fence && SHORTCODE_LANGS.has(fence[1].toLowerCase())) {
            const lang = fence[1].toLowerCase();
            const bodyLines = [];
            i += 1;
            while (i < lines.length && !/^```\s*$/.test(lines[i])) {
                bodyLines.push(lines[i]);
                i += 1;
            }
            if (i >= lines.length) throw new Error(`短代码 \`\`\`${lang} 未闭合`);
            i += 1;
            const html = renderShortcode(lang, bodyLines.join('\n'));
            const token = `${placeholderPrefix}${out.length}`;
            out.push(html);
            result.push(`\n\n<!--${token}-->\n\n`);
            continue;
        }
        const callout = line.match(/^>\s*\[!([A-Za-z][\w-]*)\]([+-])?\s*(.*)$/);
        if (callout) {
            const rawType = callout[1].toLowerCase();
            const kind = CALLOUT_TYPE_ALIASES[rawType] || 'note';
            const fold = callout[2] || '';
            const title = (callout[3] || rawType.charAt(0).toUpperCase() + rawType.slice(1)).trim();
            const bodyLines = [];
            i += 1;
            while (i < lines.length && /^>/.test(lines[i])) {
                bodyLines.push(lines[i].replace(/^>\s?/, ''));
                i += 1;
            }
            const bodyHtml = renderMarkdownInternal(bodyLines.join('\n'), `${placeholderPrefix}CALLOUT${calloutSeq++}_`);
            const html = fold
                ? `<details class="callout callout-${kind}" data-callout="${escapeAttr(rawType)}" data-fold="${escapeAttr(fold)}"${fold === '+' ? ' open' : ''}>` +
                  `<summary class="callout-title">${escapeHtml(title)}</summary>` +
                  `<div class="callout-body">${bodyHtml}</div>` +
                  `</details>`
                : `<div class="callout callout-${kind}" data-callout="${escapeAttr(rawType)}">` +
                  `<div class="callout-title">${escapeHtml(title)}</div>` +
                  `<div class="callout-body">${bodyHtml}</div>` +
                  `</div>`;
            const token = `${placeholderPrefix}${out.length}`;
            out.push(html);
            result.push(`\n\n<!--${token}-->\n\n`);
            continue;
        }
        result.push(line);
        i += 1;
    }
    return result.join('\n');
}

function restorePlaceholders(html, out, placeholderPrefix) {
    let result = html;
    for (let index = 0; index < out.length; index += 1) {
        const token = `${placeholderPrefix}${index}`;
        const htmlToken = `<!--${token}-->`;
        result = result.split(htmlToken).join(out[index]);
        result = result.split(`<p>${htmlToken}</p>`).join(out[index]);
    }
    return result;
}

function transformWideImages(html) {
    let result = String(html ?? '');
    result = result.replace(/<p>\s*(<img\b[^>]*>)\s*<!--\s*wide\s*-->\s*<\/p>/g, (_, img) => {
        return `<figure class="kg-card kg-image-card kg-width-wide">${img}</figure>`;
    });
    result = result.replace(/\s*<!--\s*wide\s*-->/g, '');
    return result;
}

export function renderMarkdownInternal(markdown, placeholderPrefix = '__SC_') {
    const out = [];
    const source = String(markdown ?? '').replace(/\r\n/g, '\n');
    const lines = source.split('\n');
    const prepared = extractBlocks(lines, placeholderPrefix, out);
    const html = marked.parse(prepared, { gfm: true, breaks: false, async: false });
    return transformWideImages(restorePlaceholders(html, out, placeholderPrefix));
}

/**
 * Markdown（含 Obsidian 短代码/callout）→ HTML。
 */
export function renderObsidianBody(markdown, options = {}) {
    const { resolveWikiLink } = options;
    let source = String(markdown ?? '').replace(/\r\n/g, '\n');
    if (typeof resolveWikiLink === 'function') {
        source = replaceWikiLinks(source, (link, ctx) => {
            const hit = resolveWikiLink(link, ctx);
            if (!hit) return link.fallback;
            const label = String(link.alias || link.label || hit.title || hit.slug || hit.id || '');
            const anchor = link.anchor ? `#${encodeWikiAnchor(link.anchor)}` : '';
            return `<a class="link-internal" href="${escapeAttr(`${hit.href}${anchor}`)}">${escapeHtml(label)}</a>`;
        });
    }
    calloutSeq = 0;
    const out = [];
    const lines = source.split('\n');
    const prepared = extractBlocks(lines, '__SC_', out);
    const html = marked.parse(prepared, { gfm: true, breaks: false, async: false });
    return assignHeadingIds(transformWideImages(restorePlaceholders(html, out, '__SC_')));
}

/** Markdown / Obsidian 源文或摘要压成纯文本（与 src/lib/plain-excerpt.ts 规则一致，单测守卫）。 */
export function plainExcerptText(value) {
    const decodeEntities = (input) =>
        String(input)
            .replace(/&nbsp;/gi, ' ')
            .replace(/&quot;/gi, '"')
            .replace(/&#39;|&apos;/gi, "'")
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
            .replace(/&amp;/gi, '&');

    let text = String(value ?? '')
        .replace(/^\uFEFF/, '')
        .replace(/\r\n?/g, '\n')
        .replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '')
        .replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$/gm, ' ')
        .replace(/^[ \t]*~~~[^\n]*\n[\s\S]*?^[ \t]*~~~[ \t]*$/gm, ' ')
        .replace(/^[ \t]*(?:```|~~~)[\s\S]*$/gm, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/%%[\s\S]*?%%/g, ' ')
        .replace(/^\[\^[^\]]+\]:.*$/gm, ' ')
        .replace(/!\[\[[^\]]*\]\]/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
            if (alias && alias.trim()) return alias;
            const parts = target.split('#')[0].split('/').filter(Boolean);
            const leaf = parts[parts.length - 1] || '';
            return leaf.replace(/\.md$/i, '');
        })
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
        .replace(/^[ \t]*(?:>[ \t]*)+\[!([A-Za-z][\w-]*)\][+-]?[ \t]*(.*)$/gm, '$2')
        .replace(/\[!([A-Za-z][\w-]*)\][+-]?(?=\s|$)/g, ' ')
        .replace(/^[ \t]*(?:>[ \t]*)+/gm, '');

    text = decodeEntities(text.replace(/<[^>]+>/g, ' '))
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

/** 从 Markdown 正文生成默认摘要（去短代码块/callout 标记/链接与格式语法，截取前 120 字）。 */
export function deriveExcerpt(markdown, maxLength = 120) {
    const text = plainExcerptText(markdown);
    return text.length <= maxLength ? text : `${text.slice(0, maxLength).trimEnd()}…`;
}

export function estimateReadingTime(markdown) {
    const plain = deriveExcerpt(markdown, 100000);
    return Math.max(1, Math.round(plain.length / 300));
}
