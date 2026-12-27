/**
 * Ghost 特殊卡片与块级 HTML 元素（图片/画廊/代码/Callout/书签/视频/折叠/列表/表格）转 Markdown 辅助函数。
 */

export const CALLOUT_TYPES = {
    'kg-callout-card-blue': 'info',
    'kg-callout-card-yellow': 'tip',
    'kg-callout-card-red': 'warning',
    'kg-callout-card-green': 'success',
    'kg-callout-card-pink': 'example',
    'kg-callout-card-grey': 'note',
    'kg-callout-card-white': 'note'
};

export const LONG_TAIL_CARDS = new Set([
    'kg-product-card',
    'kg-file-card',
    'kg-audio-card',
    'kg-header-card',
    'kg-button-card',
    'kg-cta-card'
]);

export const HTML_TAGS = new Set([
    'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark',
    'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr'
]);

export function classListOf(node) {
    const raw = node.getAttribute?.('class') || '';
    return raw.split(/\s+/).filter(Boolean);
}

export function escapeText(text) {
    return String(text ?? '')
        .replace(/([\\`*_{}\[\]])/g, '\\$1')
        .replace(/^([ \t]*)(#{1,6}[ \t])/gm, (_, space, marker) => `${space}\\${marker}`)
        .replace(/^([ \t]*)([-+][ \t]|\d+\.[ \t])/gm, (_, space, marker) => `${space}\\${marker}`);
}

export function fenced(lang, code) {
    const body = String(code ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    const longest = Math.max(2, ...Array.from(body.matchAll(/`+/g), (m) => m[0].length));
    const fence = '`'.repeat(longest + 1);
    return `${fence}${lang || ''}\n${body}\n${fence}`;
}

export function joinBlocks(parts) {
    return parts
        .map((p) => String(p).replace(/^\n+|\n+$/g, ''))
        .filter((p) => p.trim() !== '')
        .join('\n\n');
}

export function prefixLines(text, prefix) {
    return String(text)
        .split('\n')
        .map((line) => (line.trim() ? `${prefix}${line}` : prefix.trimEnd()))
        .join('\n');
}

export function preserveHtml(node) {
    return String(node.outerHTML || node.toString() || '')
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .trim();
}

export function preserveHtmlRaw(node) {
    return String(node.outerHTML || node.toString() || '').trim();
}

/** 保留长尾 HTML，但把 src 属性过一遍站内链接/附件映射重写（audio/source 等）。 */
export function preserveHtmlWithSrcRewrite(node, ctx, slug, rewriteHref) {
    const clone = typeof node.cloneNode === 'function' ? node.cloneNode(true) : node;
    const elements = [clone, ...Array.from(clone.querySelectorAll?.('[src]') || [])];
    for (const element of elements) {
        if (!element?.getAttribute) continue;
        const src = element.getAttribute('src');
        if (src) element.setAttribute('src', rewriteHref(src, ctx, slug) || src);
    }
    return preserveHtml(clone);
}

export function convertImageCard(node, ctx, slug, ops) {
    const img = node.querySelector('img');
    if (!img) return '';
    const src = ops.rewriteHref(img.getAttribute('src') || '', ctx, slug);
    if (!src) return '';
    const alt = img.getAttribute('alt') || '';
    const figcaption = node.querySelector('figcaption');
    const caption = figcaption ? ops.convertInlineChildren(figcaption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
    const classes = classListOf(node);
    const marker = classes.includes('kg-width-full') ? ' <!-- full -->' : classes.includes('kg-width-wide') ? ' <!-- wide -->' : '';
    const lines = [`![${escapeText(alt)}](${src})${marker}`];
    if (caption) lines.push(`*${caption}*`);
    return lines.join('\n\n');
}

export function convertGallery(node, ctx, slug, ops) {
    const rows = [];
    for (const img of Array.from(node.querySelectorAll('img'))) {
        const src = ops.rewriteHref(img.getAttribute('src') || '', ctx, slug);
        if (!src) continue;
        const alt = (img.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
        rows.push(alt ? `${src} | ${alt}` : src);
    }
    if (!rows.length) return '';
    const figcaption = node.querySelector('figcaption');
    const caption = figcaption ? ops.convertInlineChildren(figcaption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
    return [fenced('gallery', rows.join('\n')), caption ? `*${caption}*` : ''].filter(Boolean).join('\n\n');
}

export function convertCodeCard(node, ctx, slug, ops) {
    const pre = node.querySelector('pre');
    const code = pre?.querySelector?.('code') || pre;
    const langClass = code?.getAttribute?.('class') || '';
    const lang = (langClass.match(/language-([A-Za-z0-9_+-]+)/) || [])[1] || '';
    const raw = code?.textContent ?? '';
    const figcaption = node.querySelector('figcaption');
    const caption = figcaption ? ops.convertInlineChildren(figcaption, ctx, slug).replace(/\s+/g, ' ').trim() : '';
    return [fenced(lang, raw), caption ? `*${caption}*` : ''].filter(Boolean).join('\n\n');
}

export function convertPre(node) {
    const code = node.querySelector('code') || node;
    const langClass = code.getAttribute('class') || '';
    const lang = (langClass.match(/language-([A-Za-z0-9_+-]+)/) || [])[1] || '';
    return fenced(lang, code.textContent ?? '');
}

export function convertCallout(node, ctx, slug, ops) {
    const classes = classListOf(node);
    const typeKey = classes.find((name) => CALLOUT_TYPES[name]);
    const type = typeKey ? CALLOUT_TYPES[typeKey] : 'info';
    const emoji = node.querySelector('.kg-callout-emoji')?.textContent?.trim() || '';
    const textNode = node.querySelector('.kg-callout-text') || node;
    const body =
        joinBlocks(ops.convertChildren(textNode, ctx, slug)).trim() || ops.convertInlineChildren(textNode, ctx, slug).trim();
    const header = `> [!${type}]${emoji ? ` ${emoji}` : ''}`;
    const lines = body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    return [header, ...lines].join('\n');
}

export function convertBookmarkCard(node, ctx, slug, ops) {
    const link = node.querySelector('a.kg-bookmark-container') || node.querySelector('a');
    const href = ops.rewriteHref(link?.getAttribute('href') || '', ctx, slug);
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

export function videoSrc(node, ctx, slug, rewriteHref) {
    const direct = node.getAttribute('src');
    if (direct) return rewriteHref(direct, ctx, slug);
    const source = node.querySelector('source');
    if (source?.getAttribute('src')) return rewriteHref(source.getAttribute('src'), ctx, slug);
    for (const child of Array.from(node.childNodes || [])) {
        if (child.nodeType === 1) {
            const nested = videoSrc(child, ctx, slug, rewriteHref);
            if (nested) return nested;
        }
    }
    return '';
}

export function videoPoster(node, ctx, slug, rewriteHref) {
    const poster = node.getAttribute('poster');
    if (poster && !poster.includes('img.spacergif.org')) return rewriteHref(poster, ctx, slug);
    const style = node.getAttribute('style') || '';
    const m = style.match(/url\(['"]?([^'")]+)['"]?\)/);
    if (m && !m[1].includes('img.spacergif.org')) return rewriteHref(m[1], ctx, slug);
    return '';
}

export function videoBlock(src, poster, node) {
    if (!src) return '';
    const fields = [`src: ${src}`];
    if (poster) fields.push(`poster: ${poster}`);
    const width = node.getAttribute('width');
    const height = node.getAttribute('height');
    if (width) fields.push(`width: ${width}`);
    if (height) fields.push(`height: ${height}`);
    return fenced('video', fields.join('\n'));
}

export function convertVideoCard(node, ctx, slug, ops) {
    const video = node.querySelector('video');
    if (!video) return '';
    const src = videoSrc(video, ctx, slug, ops.rewriteHref);
    const poster =
        (node.getAttribute('data-kg-thumbnail') && ops.rewriteHref(node.getAttribute('data-kg-thumbnail'), ctx, slug)) ||
        videoPoster(video, ctx, slug, ops.rewriteHref);
    return videoBlock(src, poster, video);
}

export function convertToggle(node, ctx, slug, ops) {
    const titleNode = node.querySelector('.kg-toggle-heading-text');
    const title = titleNode ? ops.convertInlineChildren(titleNode, ctx, slug).replace(/\s+/g, ' ').trim() : '详情';
    const content = node.querySelector('.kg-toggle-content');
    const body = content ? joinBlocks(ops.convertChildren(content, ctx, slug)).trim() : '';
    const header = `> [!faq]- ${title || '详情'}`;
    if (!body) return header;
    const lines = body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    return [header, ...lines].join('\n');
}

export function convertDetails(node, ctx, slug, ops) {
    let title = node.getAttribute('title') || '';
    if (!title) {
        const summary = node.querySelector('summary');
        title = summary ? ops.convertInlineChildren(summary, ctx, slug).trim() : '';
    }
    if (!title) title = '详情';
    const cloneChildren = Array.from(node.childNodes || []).filter(
        (child) => !(child.nodeType === 1 && child.tagName?.toLowerCase() === 'summary')
    );
    const wrapper = node.ownerDocument.createElement('div');
    for (const child of cloneChildren) wrapper.appendChild(child.cloneNode(true));
    const body = joinBlocks(ops.convertChildren(wrapper, ctx, slug)).trim();
    const header = `> [!faq]- ${title}`;
    if (!body) return header;
    const lines = body.split('\n').map((line) => (line.trim() ? `> ${line}` : '>'));
    return [header, ...lines].join('\n');
}

export function convertList(node, ctx, slug, ordered, ops) {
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
        const text = ops.convertInlineChildren(wrapper, ctx, slug).trim().replace(/\n+/g, ' ');
        if (ordered) {
            const start = Number(node.getAttribute('start') || 1) || 1;
            lines.push(`${start + index}. ${text}`);
        } else {
            lines.push(`- ${text}`);
        }
        for (const nestedList of nested) {
            const sub = convertList(nestedList, ctx, slug, nestedList.tagName?.toLowerCase() === 'ol', ops);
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

export function convertTable(node, ctx, slug, ops) {
    const rows = Array.from(node.querySelectorAll('tr'));
    if (!rows.length) return '';
    const cellsOf = (tr) =>
        Array.from(tr.children || [])
            .filter((cell) => /^(td|th)$/i.test(cell.tagName || ''))
            .map((cell) => ops.convertInlineChildren(cell, ctx, slug).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'));
    const matrix = rows.map(cellsOf);
    const width = Math.max(...matrix.map((row) => row.length));
    if (width === 0) return '';
    const pad = (row) => [...row, ...Array(width - row.length).fill('')];
    const header = pad(matrix[0]);
    const separator = header.map(() => '---');
    const body = matrix.slice(1).map(pad);
    return [header, separator, ...body].map((row) => `| ${row.join(' | ')} |`).join('\n');
}
