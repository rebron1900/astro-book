/**
 * Ghost HTML → Obsidian Markdown 核心转换管线（上下文、链接/附件重写与 DOM 节点分发）。
 */
import { parseHTML } from 'linkedom';
import {
    HTML_TAGS,
    LONG_TAIL_CARDS,
    classListOf,
    convertBookmarkCard,
    convertCallout,
    convertCodeCard,
    convertDetails,
    convertGallery,
    convertImageCard,
    convertList,
    convertPre,
    convertTable,
    convertToggle,
    convertVideoCard,
    escapeText,
    fenced,
    joinBlocks,
    prefixLines,
    preserveHtml,
    preserveHtmlRaw,
    preserveHtmlWithSrcRewrite,
    videoBlock,
    videoPoster,
    videoSrc
} from './ghost-cards.mjs';

const IFRAME_WHITELIST = [
    'player.bilibili.com',
    'www.bilibili.com',
    'bilibili.com',
    'www.youtube.com',
    'youtube.com',
    'www.youtube-nocookie.com',
    'music.163.com',
    'v.qq.com',
    'player.youku.com',
    'youku.com',
    'player.vimeo.com',
    'vimeo.com'
];

function normalizeUrl(url) {
    const raw = String(url ?? '').trim();
    if (!raw) return '';
    if (raw.startsWith('//')) return `https:${raw}`;
    return raw;
}

function iframeHost(src) {
    try {
        return new URL(normalizeUrl(src)).hostname.toLowerCase();
    } catch {
        return '';
    }
}

export function isWhitelistedIframe(src) {
    const host = iframeHost(src);
    return Boolean(host) && IFRAME_WHITELIST.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/**
 * 创建一次转换上下文。
 * ctx.slugs：全站已知文章/页面 slug 集合（用于 cms.1900.live 站内链改相对链接）
 * ctx.attachmentMap：附件替换映射（可选）
 * ctx.stats：统计计数与清单
 */
export function createConvertContext(options = {}) {
    return {
        slugs: options.slugs instanceof Set ? options.slugs : new Set(options.slugs || []),
        attachmentMap: options.attachmentMap || null,
        stats: {
            blocks: {},
            longTail: [],
            unrecognized: [],
            replacements: [],
            internalLinks: 0,
            remainingCmsLinks: 0,
            attachments: new Map(),
            skippedScripts: 0
        }
    };
}

function bump(stats, key, n = 1) {
    stats.blocks[key] = (stats.blocks[key] || 0) + n;
}

function recordAttachment(url, ctx, slug, replacement = null) {
    if (!/^https?:\/\/cms\.1900\.live\//.test(url)) return;
    if (!/\/content\/(media|files)\//.test(url) && !/\/mp3\//.test(url) && !/audiojs\//.test(url)) return;
    const existing = ctx.stats.attachments.get(url);
    if (existing) {
        existing.occurrences += 1;
        if (slug && !existing.posts.includes(slug)) existing.posts.push(slug);
        if (replacement) existing.replacement = replacement;
    } else {
        ctx.stats.attachments.set(url, { url, occurrences: 1, posts: slug ? [slug] : [], replacement });
    }
}

function applyAttachmentMap(url, ctx, slug) {
    if (!ctx.attachmentMap) return url;
    const mapped = ctx.attachmentMap[url];
    if (!mapped) return url;
    recordAttachment(url, ctx, slug, mapped);
    ctx.stats.replacements.push({ from: url, to: mapped, slug });
    return mapped;
}

/** cms.1900.live 的站内文章链改相对路径；其它链接保持。 */
export function rewriteHref(href, ctx, slug) {
    let url = String(href ?? '').trim();
    if (!url) return '';
    url = normalizeUrl(url);
    const m = url.match(/^https?:\/\/cms\.1900\.live\/([^/?#]+)\/?(?:([?#].*))?$/);
    if (m) {
        const target = m[1];
        const tail = m[2] || '';
        if (ctx.slugs.has(target)) {
            ctx.stats.internalLinks += 1;
            return `/${target}/${tail}`;
        }
    }
    if (/^https?:\/\/cms\.1900\.live\//.test(url)) {
        const mapped = applyAttachmentMap(url, ctx, slug);
        if (mapped !== url) return mapped;
        recordAttachment(url, ctx, slug);
    }
    return url;
}

function convertChildren(node, ctx, slug, options = {}) {
    const parts = [];
    for (const child of Array.from(node.childNodes || [])) {
        const piece = convertNode(child, ctx, slug, options);
        if (piece != null && piece !== '') parts.push(piece);
    }
    return parts;
}

function convertInlineChildren(node, ctx, slug) {
    return convertChildren(node, ctx, slug, { inline: true }).join('');
}

const cardOps = {
    convertChildren,
    convertInlineChildren,
    rewriteHref
};

function convertNode(node, ctx, slug, options = {}) {
    if (!node) return '';
    if (node.nodeType === 3) return escapeText(node.textContent ?? '');
    if (node.nodeType === 8) return '';
    if (node.nodeType !== 1) return '';
    const tag = String(node.tagName || node.nodeName || '').toLowerCase();
    if (!tag) return '';

    /* ---------- Ghost 特殊卡片 ---------- */
    if (tag === 'figure' || tag === 'div') {
        const classes = classListOf(node);
        if (classes.includes('kg-gallery-card')) {
            bump(ctx.stats, 'kg-gallery-card');
            return convertGallery(node, ctx, slug, cardOps);
        }
        if (classes.includes('kg-image-card')) {
            bump(ctx.stats, 'kg-image-card');
            return convertImageCard(node, ctx, slug, cardOps);
        }
        if (classes.includes('kg-code-card')) {
            bump(ctx.stats, 'kg-code-card');
            return convertCodeCard(node, ctx, slug, cardOps);
        }
        if (classes.includes('kg-callout-card')) {
            bump(ctx.stats, 'kg-callout-card');
            return convertCallout(node, ctx, slug, cardOps);
        }
        if (classes.includes('kg-bookmark-card')) {
            bump(ctx.stats, 'kg-bookmark-card');
            return convertBookmarkCard(node, ctx, slug, cardOps);
        }
        if (classes.includes('kg-video-card')) {
            bump(ctx.stats, 'kg-video-card');
            return convertVideoCard(node, ctx, slug, cardOps);
        }
        if (classes.includes('kg-toggle-card')) {
            bump(ctx.stats, 'kg-toggle-card');
            return convertToggle(node, ctx, slug, cardOps);
        }
        const longTail = classes.find((name) => LONG_TAIL_CARDS.has(name));
        if (longTail) {
            bump(ctx.stats, longTail);
            ctx.stats.longTail.push({ slug, type: longTail, kind: 'card' });
            return preserveHtml(node);
        }
        if (classes.includes('kg-card')) {
            bump(ctx.stats, 'kg-card-unknown');
            ctx.stats.unrecognized.push({ slug, type: classes.join('.'), kind: 'unknown-card' });
            ctx.stats.longTail.push({ slug, type: classes.join('.'), kind: 'unknown-card' });
            return preserveHtml(node);
        }
        if (classes.includes('kg-blockquote-alt')) {
            const inner = joinBlocks(convertChildren(node, ctx, slug));
            return prefixLines(inner, '> ');
        }
    }

    if (tag === 'ogcard') {
        bump(ctx.stats, 'ogcard');
        const url = rewriteHref(node.getAttribute('href') || '', ctx, slug);
        return fenced('bookmark', `url: ${url}`);
    }

    if (tag === 'iframe') {
        const src = rewriteHref(node.getAttribute('src') || '', ctx, slug);
        if (isWhitelistedIframe(src)) {
            bump(ctx.stats, 'iframe-whitelist');
            const title = node.getAttribute('title') || node.getAttribute('aria-label') || '';
            return fenced('embed', [`src: ${src}`, title ? `title: ${title}` : ''].filter(Boolean).join('\n'));
        }
        bump(ctx.stats, 'iframe-longtail');
        ctx.stats.longTail.push({ slug, type: 'iframe', kind: 'iframe', src: iframeHost(src) || src.slice(0, 60) });
        return preserveHtml(node);
    }

    if (tag === 'video') {
        const src = videoSrc(node, ctx, slug, rewriteHref);
        const poster = videoPoster(node, ctx, slug, rewriteHref);
        bump(ctx.stats, 'video');
        return videoBlock(src, poster, node);
    }

    if (tag === 'audio') {
        bump(ctx.stats, 'audio');
        const audioSrc = node.getAttribute('src') || node.querySelector('source')?.getAttribute('src') || '';
        if (!audioSrc) {
            return `&lt;audio&gt;${convertInlineChildren(node, ctx, slug)}&lt;/audio&gt;`;
        }
        ctx.stats.longTail.push({ slug, type: 'audio', kind: 'audio', src: String(audioSrc).slice(0, 120) });
        return preserveHtmlWithSrcRewrite(node, ctx, slug, rewriteHref);
    }

    if (tag === 'script' || tag === 'style') {
        bump(ctx.stats, tag);
        ctx.stats.longTail.push({ slug, type: tag, kind: tag });
        return preserveHtmlRaw(node);
    }

    if (tag === 'details') {
        bump(ctx.stats, 'details');
        return convertDetails(node, ctx, slug, cardOps);
    }

    if (tag === 'figure') {
        const caption = Array.from(node.children || []).find((c) => c.tagName?.toLowerCase() === 'figcaption');
        const body = joinBlocks(
            Array.from(node.childNodes || [])
                .filter((c) => c !== caption)
                .map((c) => convertNode(c, ctx, slug))
        );
        const cap = caption ? convertInlineChildren(caption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
        return joinBlocks([body, cap ? `*${cap}*` : '']);
    }

    /* ---------- 常规块级与行内标签 ---------- */
    switch (tag) {
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6': {
            const level = Number(tag[1]);
            const text = convertInlineChildren(node, ctx, slug).replace(/\s+/g, ' ').trim();
            return `${'#'.repeat(level)} ${text}`;
        }
        case 'p':
            return convertInlineChildren(node, ctx, slug).trim();
        case 'hr':
            return '---';
        case 'br':
            return '\n';
        case 'blockquote':
            return prefixLines(joinBlocks(convertChildren(node, ctx, slug)), '> ');
        case 'pre':
            return convertPre(node);
        case 'ul':
        case 'ol':
            return convertList(node, ctx, slug, tag === 'ol', cardOps);
        case 'table':
            return convertTable(node, ctx, slug, cardOps);
        case 'img': {
            const src = rewriteHref(node.getAttribute('src') || '', ctx, slug);
            if (!src) return '';
            const alt = node.getAttribute('alt') || '';
            return `![${escapeText(alt)}](${src})`;
        }
        case 'code': {
            const raw = String(node.textContent ?? '').replace(/\n+/g, ' ');
            if (!raw) return '';
            const longest = Math.max(0, ...Array.from(raw.matchAll(/`+/g), (m) => m[0].length));
            const ticks = '`'.repeat(longest + 1);
            const pad = raw.startsWith('`') || raw.endsWith('`') ? ' ' : '';
            return `${ticks}${pad}${raw}${pad}${ticks}`;
        }
        case 'strong':
        case 'b': {
            const inner = convertInlineChildren(node, ctx, slug).trim();
            return inner ? `**${inner}**` : '';
        }
        case 'em':
        case 'i': {
            const inner = convertInlineChildren(node, ctx, slug).trim();
            return inner ? `*${inner}*` : '';
        }
        case 'del':
        case 's':
        case 'strike': {
            const inner = convertInlineChildren(node, ctx, slug).trim();
            return inner ? `~~${inner}~~` : '';
        }
        case 'mark': {
            const inner = convertInlineChildren(node, ctx, slug).trim();
            return inner ? `==${inner}==` : '';
        }
        case 'kbd':
        case 'sup':
        case 'sub':
            return `<${tag}>${convertInlineChildren(node, ctx, slug)}</${tag}>`;
        case 'a': {
            const href = rewriteHref(node.getAttribute('href') || '', ctx, slug);
            const inner = convertInlineChildren(node, ctx, slug).trim() || href;
            if (!href) return inner;
            return `[${inner}](${href})`;
        }
        case 'figcaption': {
            const text = convertInlineChildren(node, ctx, slug).trim();
            return text ? `*${text}*` : '';
        }
        case 'dl':
        case 'dt':
        case 'dd':
        case 'embed':
        case 'object':
        case 'param':
        case 'columns':
        case 'now':
        case 'test':
        case 'html':
        case 'title': {
            bump(ctx.stats, `html:${tag}`);
            ctx.stats.longTail.push({ slug, type: tag, kind: 'html-tag' });
            return preserveHtml(node);
        }
        case 'div':
        case 'section':
        case 'article':
        case 'main':
        case 'header':
        case 'footer':
        case 'aside': {
            if (options.inline) return convertInlineChildren(node, ctx, slug);
            const blockChildren = Array.from(node.childNodes || []).filter((child) => {
                if (child.nodeType === 3) return Boolean(String(child.textContent || '').trim());
                return child.nodeType === 1;
            });
            const allInline = blockChildren.every(
                (child) => child.nodeType === 3 || HTML_TAGS.has(String(child.tagName || '').toLowerCase())
            );
            if (allInline) return convertInlineChildren(node, ctx, slug).trim();
            return joinBlocks(convertChildren(node, ctx, slug));
        }
        default: {
            if (HTML_TAGS.has(tag) || options.inline) {
                return convertInlineChildren(node, ctx, slug);
            }
            return joinBlocks(convertChildren(node, ctx, slug));
        }
    }
}

/**
 * 把 Ghost 的 HTML 正文转换为 Obsidian Markdown。
 * 返回 { markdown, stats, ctx }（stats 是 ctx.stats 的引用）。
 */
export function convertGhostHtml(html, options = {}) {
    const ctx = options.ctx || createConvertContext(options);
    const slug = options.slug || '';
    const source = String(html ?? '');
    if (!source.trim()) return { markdown: '', stats: ctx.stats, ctx };

    const { document } = parseHTML(`<html><body><div id="__root">${source}</div></body></html>`);
    const root = document.getElementById('__root') || document.body;
    const markdown = joinBlocks(convertChildren(root, ctx, slug));
    return { markdown, stats: ctx.stats, ctx };
}
