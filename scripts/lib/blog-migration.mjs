/**
 * Ghost HTML → Obsidian Markdown 的转换函数（T3 迁移核心）。
 *
 * 纯函数为主，方便单测；磁盘写入、统计与 CLI 在 scripts/migrate-ghost-to-obsidian.mjs。
 * 约定（与转换对账报告一致）：
 * - kg-image-card → `![alt](src)`；图注写在下一行 `*caption*`；
 *   宽图/全宽在图片行尾追加 `<!-- wide -->` / `<!-- full -->`（HTML 注释，不渲染但可读）。
 * - kg-gallery-card → ```gallery 静态块，每行 `src | alt`。
 * - kg-code-card / <pre> → 原生 fenced code（围栏长度自动避开代码里的反引号）。
 * - kg-callout-card → Obsidian callout `> [!type] emoji`。
 * - kg-bookmark-card / <ogcard> → ```bookmark 静态快照（key: value）。
 * - 白名单 iframe / <video> → ```embed / ```video。
 * - kg-toggle-card / <details> → `> [!faq]- 标题`。
 * - <script> / <style> / 长尾卡片（product/file/audio/header/button 等）保留可读 HTML。
 */
import { parseHTML } from 'linkedom';

/* ------------------------------ 脱敏 ------------------------------ */

const SECRET_PATTERNS = [
    { name: 'github_pat', re: /github_pat_[A-Za-z0-9_]{20,}/g },
    { name: 'github_ghp', re: /ghp_[A-Za-z0-9]{20,}/g },
    { name: 'github_gho', re: /gho_[A-Za-z0-9]{20,}/g },
    { name: 'github_ghu', re: /ghu_[A-Za-z0-9]{20,}/g },
    { name: 'github_ghs', re: /ghs_[A-Za-z0-9]{20,}/g },
    { name: 'github_ghr', re: /ghr_[A-Za-z0-9]{20,}/g },
    { name: 'aws_access_key', re: /\bAKIA[0-9A-Z]{16}\b/g },
    { name: 'slack_token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/g },
    { name: 'openai_key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g }
];

export const REDACTED = '<REDACTED>';

/** 扫描文本里的敏感令牌，只返回类型与数量，绝不返回明文。 */
export function scanSecrets(text) {
    const hits = [];
    const source = String(text ?? '');
    for (const pattern of SECRET_PATTERNS) {
        const matches = source.match(pattern.re);
        if (matches && matches.length) hits.push({ name: pattern.name, count: matches.length });
    }
    return hits;
}

/** 替换敏感令牌为 <REDACTED>，返回 { text, replaced:[{name,count}] }。 */
export function redactSecrets(text) {
    let output = String(text ?? '');
    const replaced = [];
    for (const pattern of SECRET_PATTERNS) {
        let count = 0;
        output = output.replace(pattern.re, () => {
            count += 1;
            return REDACTED;
        });
        if (count > 0) replaced.push({ name: pattern.name, count });
    }
    return { text: output, replaced };
}

/* ------------------------------ 标签与文件名 ------------------------------ */

/** 内部标签从公开 tags 中分离。 */
export function splitTags(tags) {
    const list = Array.isArray(tags) ? tags : [];
    const publicTags = [];
    const places = [];
    const albums = [];
    const internal = [];
    let fullwidth = false;
    for (const raw of list) {
        const name = typeof raw === 'string' ? raw : String(raw?.name ?? '');
        const visibility = typeof raw === 'object' && raw ? raw.visibility : undefined;
        const clean = name.trim();
        if (!clean) continue;
        if (/^#?地点-/.test(clean)) {
            places.push(clean.replace(/^#?地点-/, ''));
            continue;
        }
        if (/^#?相册-/.test(clean)) {
            albums.push(clean.replace(/^#?相册-/, ''));
            continue;
        }
        if (clean === '#page-fullwidth' || clean === 'page-fullwidth' || clean === 'hash-page-fullwidth') {
            fullwidth = true;
            continue;
        }
        if (visibility && visibility !== 'public') {
            if (!internal.includes(clean)) internal.push(clean);
            continue;
        }
        if (!publicTags.includes(clean)) publicTags.push(clean);
    }
    return { tags: publicTags, places, albums, fullwidth, internal };
}

const FILENAME_MAP = new Map([
    ['\\', '＼'],
    ['/', '／'],
    [':', '：'],
    ['*', '＊'],
    ['?', '？'],
    ['"', '＂'],
    ['<', '＜'],
    ['>', '＞'],
    ['|', '｜'],
    ['[', '［'],
    [']', '］'],
    ['#', '＃'],
    ['^', '＾']
]);

/** 把标题清洗成跨平台安全的文件名（保留中文，替换非法字符为全角等价字符）。 */
export function sanitizeFilename(title) {
    let name = String(title ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/[\\/:*?"<>|#^\[\]]/g, (ch) => FILENAME_MAP.get(ch) ?? '_')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!name) name = '未命名';
    // 绝大多数文件系统单段上限 255 字节，中文 3 字节；留出重名后缀与 .md 的空间
    if ([...name].length > 80) name = [...name].slice(0, 80).join('').trim();
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = `_${name}`;
    return name;
}

/**
 * 同年重名分配文件名：按给定顺序（通常 published_at 升序）第一个保留原名，
 * 后续依次 `原名 (2)`、`原名 (3)`。大小写不敏感判重。
 */
export function assignFilenames(entries) {
    const used = new Set();
    const results = [];
    for (const entry of entries) {
        const base = sanitizeFilename(entry.title);
        let name = base;
        let order = 1;
        while (used.has(name.toLowerCase())) {
            order += 1;
            name = `${base} (${order})`;
        }
        used.add(name.toLowerCase());
        results.push({ ...entry, filename: name, duplicateOrder: order });
    }
    return results;
}

/** 找出帖子年份：published_at 优先；演示占位年份（<2000）退回 created_at。 */
export function yearOfPost(post) {
    const pub = new Date(post.published_at || post.created_at || Date.now());
    const created = new Date(post.created_at || post.published_at || Date.now());
    let year = Number.isFinite(pub.getTime()) ? pub.getFullYear() : NaN;
    if (!Number.isFinite(year) || year < 2000) {
        year = Number.isFinite(created.getTime()) ? created.getFullYear() : new Date().getFullYear();
    }
    return String(year);
}

/* ------------------------------ HTML → Markdown ------------------------------ */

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

const CALLOUT_TYPES = {
    'kg-callout-card-blue': 'info',
    'kg-callout-card-yellow': 'tip',
    'kg-callout-card-red': 'warning',
    'kg-callout-card-green': 'success',
    'kg-callout-card-pink': 'example',
    'kg-callout-card-grey': 'note',
    'kg-callout-card-white': 'note'
};

const LONG_TAIL_CARDS = new Set([
    'kg-product-card',
    'kg-file-card',
    'kg-audio-card',
    'kg-header-card',
    'kg-button-card',
    'kg-cta-card'
]);

const HTML_TAGS = new Set([
    'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark',
    'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr'
]);

function classListOf(node) {
    const raw = node.getAttribute?.('class') || '';
    return raw.split(/\s+/).filter(Boolean);
}

function hasClass(node, name) {
    return classListOf(node).includes(name);
}

function escapeText(text) {
    return String(text ?? '')
        .replace(/([\\`*_{}\[\]])/g, '\\$1')
        .replace(/^([ \t]*)(#{1,6}[ \t])/gm, (_, space, marker) => `${space}\\${marker}`)
        .replace(/^([ \t]*)([-+][ \t]|\d+\.[ \t])/gm, (_, space, marker) => `${space}\\${marker}`);
}

function fenced(lang, code) {
    const body = String(code ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const longest = Math.max(2, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length));
    const fence = '`'.repeat(longest + 1);
    return `${fence}${lang || ''}\n${body}\n${fence}`;
}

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

function stripTagsHtml(html) {
    return String(html ?? '')
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[\s\S]*?<\/style>/gi, '')
        .replace(/<svg\b[\s\S]*?<\/svg>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .trim();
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
    // 内嵌附件 URL（cms.1900.live/content|mp3|audiojs…）走附件映射
    if (/^https?:\/\/cms\.1900\.live\//.test(url)) {
        const mapped = applyAttachmentMap(url, ctx, slug);
        if (mapped !== url) return mapped;
        recordAttachment(url, ctx, slug);
    }
    return url;
}

function applyAttachmentMap(url, ctx, slug) {
    if (!ctx.attachmentMap) return url;
    const mapped = ctx.attachmentMap[url];
    if (!mapped) return url;
    recordAttachment(url, ctx, slug, mapped);
    ctx.stats.replacements.push({ from: url, to: mapped, slug });
    return mapped;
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

function textOf(node) {
    return String(node?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function convertChildren(node, ctx, slug, options = {}) {
    const parts = [];
    for (const child of Array.from(node.childNodes || [])) {
        const piece = convertNode(child, ctx, slug, options);
        if (piece != null && piece !== '') parts.push(piece);
    }
    return parts;
}

function joinBlocks(parts) {
    return parts
        .map((p) => String(p).replace(/^\n+|\n+$/g, ''))
        .filter((p) => p.trim() !== '')
        .join('\n\n');
}

function convertInlineChildren(node, ctx, slug) {
    const pieces = convertChildren(node, ctx, slug, { inline: true });
    return pieces.join('');
}

function convertNode(node, ctx, slug, options = {}) {
    if (!node) return '';
    if (node.nodeType === 3) {
        return escapeText(node.textContent ?? '');
    }
    if (node.nodeType === 8) {
        // HTML 注释：Ghost 的 kg-card-begin/end 标记直接丢掉
        const comment = String(node.textContent ?? '');
        if (/kg-card-(begin|end)/.test(comment)) return '';
        return '';
    }
    if (node.nodeType !== 1) return '';
    const tag = String(node.tagName || node.nodeName || '').toLowerCase();
    if (!tag) return '';

    /* ---------- Ghost 特殊卡片 ---------- */
    if (tag === 'figure' || tag === 'div') {
        const classes = classListOf(node);
        if (classes.includes('kg-gallery-card')) {
            bump(ctx.stats, 'kg-gallery-card');
            return convertGallery(node, ctx, slug);
        }
        if (classes.includes('kg-image-card')) {
            bump(ctx.stats, 'kg-image-card');
            return convertImageCard(node, ctx, slug);
        }
        if (classes.includes('kg-code-card')) {
            bump(ctx.stats, 'kg-code-card');
            return convertCodeCard(node, ctx, slug);
        }
        if (classes.includes('kg-callout-card')) {
            bump(ctx.stats, 'kg-callout-card');
            return convertCallout(node, ctx, slug);
        }
        if (classes.includes('kg-bookmark-card')) {
            bump(ctx.stats, 'kg-bookmark-card');
            return convertBookmarkCard(node, ctx, slug);
        }
        if (classes.includes('kg-video-card')) {
            bump(ctx.stats, 'kg-video-card');
            return convertVideoCard(node, ctx, slug);
        }
        if (classes.includes('kg-toggle-card')) {
            bump(ctx.stats, 'kg-toggle-card');
            return convertToggle(node, ctx, slug);
        }
        const longTail = classes.find((name) => LONG_TAIL_CARDS.has(name));
        if (longTail) {
            bump(ctx.stats, longTail);
            ctx.stats.longTail.push({ slug, type: longTail, kind: 'card' });
            return preserveHtml(node);
        }
        // 其他带 kg-card 但未识别的块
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
        return fenced('bookmark', [`url: ${url}`].join('\n'));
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
        const src = videoSrc(node, ctx, slug);
        const poster = videoPoster(node, ctx, slug);
        bump(ctx.stats, 'video');
        return videoBlock(src, poster, node, ctx, slug);
    }

    if (tag === 'audio') {
        // Ghost 的 <audio src|source> 是真正的媒体播放器，之前落入 default 分支被拆成空串（附件静默消失）。
        // 保留可读 HTML 长尾，并把 src 走一遍链接/附件映射重写。
        bump(ctx.stats, 'audio');
        const audioSrc =
            node.getAttribute('src') ||
            node.querySelector('source')?.getAttribute('src') ||
            '';
        if (!audioSrc) {
            // 正文里当作文本提到的 <audio>（无 src/source，不是播放器）：按行内文字还原，
            // 否则浏览器会把后面的文字当成 audio 子节点隐藏掉。
            return `&lt;audio&gt;${convertInlineChildren(node, ctx, slug)}&lt;/audio&gt;`;
        }
        ctx.stats.longTail.push({ slug, type: 'audio', kind: 'audio', src: String(audioSrc).slice(0, 120) });
        return preserveHtmlWithSrcRewrite(node, ctx, slug);
    }

    if (tag === 'script' || tag === 'style') {
        bump(ctx.stats, tag);
        ctx.stats.longTail.push({ slug, type: tag, kind: tag });
        return preserveHtmlRaw(node);
    }

    if (tag === 'details') {
        bump(ctx.stats, 'details');
        return convertDetails(node, ctx, slug);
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

    /* ---------- 常规块级标签 ---------- */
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
        case 'p': {
            const inline = convertInlineChildren(node, ctx, slug).trim();
            return inline;
        }
        case 'hr':
            return '---';
        case 'br':
            return '\n';
        case 'blockquote': {
            const inner = joinBlocks(convertChildren(node, ctx, slug));
            return prefixLines(inner, '> ');
        }
        case 'pre':
            return convertPre(node);
        case 'ul':
        case 'ol':
            return convertList(node, ctx, slug, tag === 'ol');
        case 'table':
            return convertTable(node, ctx, slug);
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
        case 'sub': {
            return `<${tag}>${convertInlineChildren(node, ctx, slug)}</${tag}>`;
        }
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
            // 只有行内元素时当成一个段落，避免把一句话拆成多段
            const allInline = blockChildren.every(
                (child) => child.nodeType === 3 || HTML_TAGS.has(String(child.tagName || '').toLowerCase())
            );
            if (allInline) {
                const inline = convertInlineChildren(node, ctx, slug).trim();
                return inline;
            }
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

function prefixLines(text, prefix) {
    return String(text)
        .split('\n')
        .map((line) => (line.trim() ? `${prefix}${line}` : prefix.trimEnd()))
        .join('\n');
}

function preserveHtml(node) {
    return String(node.outerHTML || node.toString() || '')
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .trim();
}

function preserveHtmlRaw(node) {
    return String(node.outerHTML || node.toString() || '').trim();
}

/** 保留长尾 HTML，但把 src 属性过一遍站内链接/附件映射重写（audio/source 等）。 */
function preserveHtmlWithSrcRewrite(node, ctx, slug) {
    const clone = typeof node.cloneNode === 'function' ? node.cloneNode(true) : node;
    const elements = [clone, ...Array.from(clone.querySelectorAll?.('[src]') || [])];
    for (const element of elements) {
        if (!element?.getAttribute) continue;
        const src = element.getAttribute('src');
        if (src) element.setAttribute('src', rewriteHref(src, ctx, slug) || src);
    }
    return preserveHtml(clone);
}

function convertImageCard(node, ctx, slug) {
    const img = node.querySelector('img');
    if (!img) return '';
    const src = rewriteHref(img.getAttribute('src') || '', ctx, slug);
    if (!src) return '';
    const alt = img.getAttribute('alt') || '';
    const figcaption = node.querySelector('figcaption');
    const caption = figcaption ? convertInlineChildren(figcaption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
    const classes = classListOf(node);
    const marker = classes.includes('kg-width-full') ? ' <!-- full -->' : classes.includes('kg-width-wide') ? ' <!-- wide -->' : '';
    const lines = [`![${escapeText(alt)}](${src})${marker}`];
    if (caption) lines.push(`*${caption}*`);
    return lines.join('\n\n');
}

function convertGallery(node, ctx, slug) {
    const rows = [];
    for (const img of Array.from(node.querySelectorAll('img'))) {
        const src = rewriteHref(img.getAttribute('src') || '', ctx, slug);
        if (!src) continue;
        const alt = (img.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
        rows.push(alt ? `${src} | ${alt}` : src);
    }
    if (!rows.length) return '';
    const figcaption = node.querySelector('figcaption');
    const caption = figcaption ? convertInlineChildren(figcaption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
    return [fenced('gallery', rows.join('\n')), caption ? `*${caption}*` : ''].filter(Boolean).join('\n\n');
}

function convertCodeCard(node, ctx, slug) {
    const pre = node.querySelector('pre');
    const code = pre?.querySelector?.('code') || pre;
    const langClass = code?.getAttribute?.('class') || '';
    const lang = (langClass.match(/language-([A-Za-z0-9_+-]+)/) || [])[1] || '';
    const raw = code?.textContent ?? '';
    const figcaption = node.querySelector('figcaption');
    const caption = figcaption ? convertInlineChildren(figcaption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
    return [fenced(lang, raw), caption ? `*${caption}*` : ''].filter(Boolean).join('\n\n');
}

function convertPre(node) {
    const code = node.querySelector('code') || node;
    const langClass = code.getAttribute('class') || '';
    const lang = (langClass.match(/language-([A-Za-z0-9_+-]+)/) || [])[1] || '';
    return fenced(lang, code.textContent ?? '');
}

function convertCallout(node, ctx, slug) {
    const classes = classListOf(node);
    const typeKey = classes.find((name) => CALLOUT_TYPES[name]);
    const type = typeKey ? CALLOUT_TYPES[typeKey] : 'info';
    const emoji = node.querySelector('.kg-callout-emoji')?.textContent?.trim() || '';
    const textNode = node.querySelector('.kg-callout-text') || node;
    const body = joinBlocks(convertChildren(textNode, ctx, slug)).trim() || convertInlineChildren(textNode, ctx, slug).trim();
    const header = `> [!${type}]${emoji ? ` ${emoji}` : ''}`;
    const lines = body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    return [header, ...lines].join('\n');
}

function convertBookmarkCard(node, ctx, slug) {
    const link = node.querySelector('a.kg-bookmark-container') || node.querySelector('a');
    const href = rewriteHref(link?.getAttribute('href') || '', ctx, slug);
    const title = node.querySelector('.kg-bookmark-title')?.textContent?.trim() || '';
    const description = node.querySelector('.kg-bookmark-description')?.textContent?.trim() || '';
    const author = node.querySelector('.kg-bookmark-author')?.textContent?.trim() || '';
    const publisher = node.querySelector('.kg-bookmark-publisher')?.textContent?.trim() || '';
    const icon = node.querySelector('.kg-bookmark-icon')?.getAttribute('src') || '';
    const thumb = node.querySelector('.kg-bookmark-thumbnail img')?.getAttribute('src') || '';
    const fields = [
        ['url', href],
        ['title', title],
        ['description', description],
        ['author', author],
        ['publisher', publisher],
        ['icon', icon],
        ['thumbnail', thumb]
    ].filter(([, value]) => value);
    return fenced('bookmark', fields.map(([key, value]) => `${key}: ${String(value).replace(/\s+/g, ' ').trim()}`).join('\n'));
}

function videoSrc(node, ctx, slug) {
    const direct = node.getAttribute('src');
    if (direct) return rewriteHref(direct, ctx, slug);
    const source = node.querySelector('source');
    if (source?.getAttribute('src')) return rewriteHref(source.getAttribute('src'), ctx, slug);
    for (const child of Array.from(node.childNodes || [])) {
        if (child.nodeType === 1) {
            const nested = videoSrc(child, ctx, slug);
            if (nested) return nested;
        }
    }
    return '';
}

function videoPoster(node, ctx, slug) {
    const poster = node.getAttribute('poster');
    if (poster && !poster.includes('img.spacergif.org')) return rewriteHref(poster, ctx, slug);
    const style = node.getAttribute('style') || '';
    const m = style.match(/url\(['"]?([^'")]+)['"]?\)/);
    if (m && !m[1].includes('img.spacergif.org')) return rewriteHref(m[1], ctx, slug);
    return '';
}

function videoBlock(src, poster, node, ctx, slug) {
    if (!src) return '';
    const fields = [`src: ${src}`];
    if (poster) fields.push(`poster: ${poster}`);
    const width = node.getAttribute('width');
    const height = node.getAttribute('height');
    if (width) fields.push(`width: ${width}`);
    if (height) fields.push(`height: ${height}`);
    return fenced('video', fields.join('\n'));
}

function convertVideoCard(node, ctx, slug) {
    const video = node.querySelector('video');
    if (!video) return '';
    const src = videoSrc(video, ctx, slug);
    const poster =
        (node.getAttribute('data-kg-thumbnail') && rewriteHref(node.getAttribute('data-kg-thumbnail'), ctx, slug)) ||
        videoPoster(video, ctx, slug);
    return videoBlock(src, poster, video, ctx, slug);
}

function convertToggle(node, ctx, slug) {
    const titleNode = node.querySelector('.kg-toggle-heading-text');
    const title = titleNode ? convertInlineChildren(titleNode, ctx, slug).replace(/\s+/g, ' ').trim() : '详情';
    const content = node.querySelector('.kg-toggle-content');
    const body = content ? joinBlocks(convertChildren(content, ctx, slug)).trim() : '';
    const header = `> [!faq]- ${title || '详情'}`;
    if (!body) return header;
    const lines = body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    return [header, ...lines].join('\n');
}

function convertDetails(node, ctx, slug) {
    let title = node.getAttribute('title') || '';
    if (!title) {
        const summary = node.querySelector('summary');
        title = summary ? convertInlineChildren(summary, ctx, slug).trim() : '';
    }
    if (!title) title = '详情';
    const cloneChildren = Array.from(node.childNodes || []).filter(
        (child) => !(child.nodeType === 1 && child.tagName?.toLowerCase() === 'summary')
    );
    const wrapper = node.ownerDocument.createElement('div');
    for (const child of cloneChildren) wrapper.appendChild(child.cloneNode(true));
    const body = joinBlocks(convertChildren(wrapper, ctx, slug)).trim();
    const header = `> [!faq]- ${title}`;
    if (!body) return header;
    const lines = body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    return [header, ...lines].join('\n');
}

function convertList(node, ctx, slug, ordered) {
    const items = Array.from(node.children || []).filter((child) => child.tagName?.toLowerCase() === 'li');
    const lines = [];
    items.forEach((li, index) => {
        const nested = [];
        const contentNodes = [];
        for (const child of Array.from(li.childNodes || [])) {
            const childTag = child.nodeType === 1 ? String(child.tagName || '').toLowerCase() : '';
            if (childTag === 'ul' || childTag === 'ol') nested.push(child);
            else contentNodes.push(child);
        }
        const wrapper = li.ownerDocument.createElement('span');
        for (const child of contentNodes) wrapper.appendChild(child.cloneNode(true));
        let text = convertInlineChildren(wrapper, ctx, slug).trim().replace(/\n+/g, ' ');
        if (ordered) {
            const start = Number(node.getAttribute('start') || 1) || 1;
            lines.push(`${start + index}. ${text}`);
        } else {
            lines.push(`- ${text}`);
        }
        for (const nestedList of nested) {
            const sub = convertList(nestedList, ctx, slug, nestedList.tagName?.toLowerCase() === 'ol');
            lines.push(
                sub
                    .split('\n')
                    .map((line) => `  ${line}`)
                    .join('\n')
            );
        }
    });
    return lines.join('\n');
}

function convertTable(node, ctx, slug) {
    const rows = Array.from(node.querySelectorAll('tr'));
    if (!rows.length) return '';
    const cellsOf = (tr) =>
        Array.from(tr.children || [])
            .filter((cell) => /^(td|th)$/i.test(cell.tagName || ''))
            .map((cell) => convertInlineChildren(cell, ctx, slug).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'));
    const matrix = rows.map(cellsOf);
    const width = Math.max(...matrix.map((row) => row.length));
    if (width === 0) return '';
    const pad = (row) => [...row, ...Array(width - row.length).fill('')];
    const header = pad(matrix[0]);
    const separator = header.map(() => '---');
    const body = matrix.slice(1).map(pad);
    return [header, separator, ...body].map((row) => `| ${row.join(' | ')} |`).join('\n');
}

/**
 * 把 Ghost 的 HTML 正文转换为 Obsidian Markdown。
 * 返回 { markdown, stats }（stats 是 ctx.stats 的引用）。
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

/** 组装 Obsidian YAML frontmatter（字符串日期保留原时区）。 */
export function buildFrontmatter(fields) {
    // 由调用方用 js-yaml dump，这里只做字段顺序整理
    const ordered = {};
    for (const key of Object.keys(fields)) {
        const value = fields[key];
        if (value === undefined || value === null) continue;
        if (Array.isArray(value) && value.length === 0) continue;
        if (typeof value === 'string' && value === '') continue;
        ordered[key] = value;
    }
    return ordered;
}
