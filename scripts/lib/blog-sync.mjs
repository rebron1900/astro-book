/**
 * 共享的博客 Markdown 渲染与短代码解析（T4/T5）。
 *
 * - 读取 Obsidian Vault 的 `55-Blog/YYYY/*.md` 与 `55-Blog/_pages/*.md`
 * - 解析 frontmatter、draft/status、默认摘要、全局 slug 唯一强校验
 * - 把 Markdown + 短代码渲染成站点可消费的 HTML：
 *   ```gallery / ```photos / ```card / ```bookmark / ```embed / ```video
 *   → <blog-gallery> / <blog-photos> / <blog-card> / <blog-bookmark> / <blog-embed> / <blog-video>
 *   Obsidian callout `> [!info]` / `> [!faq]- 标题` → .callout HTML
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { marked } from 'marked';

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

/** 解析 frontmatter（--- … ---）。YAML 字符串日期原样保留；Date 对象转 ISO。 */
export function parseFrontmatter(raw) {
    const source = String(raw ?? '').replace(/^\uFEFF/, '');
    const match = source.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
    if (!match) return { data: {}, body: source };
    let data = {};
    try {
        data = yaml.load(match[1]) || {};
    } catch (error) {
        throw new Error(`frontmatter YAML 解析失败：${error.message}`);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('frontmatter 不是对象');
    return { data, body: source.slice(match[0].length) };
}

function normalizeDateValue(value) {
    if (value === undefined || value === null || value === '') return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const iso = value.toISOString();
        return iso.replace('.000Z', 'Z');
    }
    return String(value);
}

function normalizeStringList(value) {
    if (value === undefined || value === null) return [];
    const list = Array.isArray(value) ? value : [value];
    const out = [];
    for (const item of list) {
        for (const part of String(item).split(',')) {
            const clean = part.trim();
            if (clean && !out.includes(clean)) out.push(clean);
        }
    }
    return out;
}

function normalizeTagSlug(name, tagSlugs) {
    if (tagSlugs[name]) return tagSlugs[name];
    const clean = String(name)
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9\u4e00-\u9fff_-]/g, '')
        .replace(/^-+|-+$/g, '');
    return clean || `tag-${Buffer.from(String(name)).toString('hex').slice(0, 12)}`;
}

function buildTag(name, slug, visibility, idPrefix = 'tag:') {
    return { id: `${idPrefix}${slug}`, slug, name, visibility };
}

/* ------------------------------ Markdown 渲染 ------------------------------ */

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
        // 快照里的长文本（如 bookmark description）可能含未转义的冒号，退回按行 key: value 解析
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
        if (!Number.isInteger(limit) || limit <= 0 || limit > 500) throw new Error(`photos 短代码 limit 必须是 1..500 的整数（收到 ${raw.limit}）`);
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
                // 静态 ids 锁定：不再混入筛选条件，但保留介绍 caption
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

// callout 嵌套时的占位符前缀序号：每一层都用新的前缀，避免内外层同名令牌互相覆盖。
let calloutSeq = 0;

function extractBlocks(markdown, lines, placeholderPrefix, out) {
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
        // Obsidian callout：> [!info] 标题 / > [!faq]- 标题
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
            // 带 +/- 标记的 callout 用原生 <details>，保持折叠交互；无标记保持普通块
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
        // marked 可能把注释原样保留，也可能包进 <p>；两种都清理
        result = result.split(htmlToken).join(out[index]);
        result = result.split(`<p>${htmlToken}</p>`).join(out[index]);
    }
    return result;
}

/**
 * Ghost 宽图标记：`![alt](url) <!-- wide -->` 在 Markdown 里只是一张普通图片 + 注释。
 * 渲染后把「只含一张图片的段落」还原成 Ghost 的宽图 figure：
 *   <figure class="kg-card kg-image-card kg-width-wide"><img …></figure>
 * 段落里若还有文字则不动（只保留原图），最后统一清掉残留的注释，避免裸露在 HTML 里。
 */
function transformWideImages(html) {
    let result = String(html ?? '');
    result = result.replace(/<p>\s*(<img\b[^>]*>)\s*<!--\s*wide\s*-->\s*<\/p>/g, (_, img) => {
        return `<figure class="kg-card kg-image-card kg-width-wide">${img}</figure>`;
    });
    result = result.replace(/\s*<!--\s*wide\s*-->/g, '');
    return result;
}

function renderMarkdownInternal(markdown, placeholderPrefix = '__SC_') {
    const out = [];
    const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
    const prepared = extractBlocks(markdown, lines, placeholderPrefix, out);
    const html = marked.parse(prepared, { gfm: true, breaks: false, async: false });
    return transformWideImages(restorePlaceholders(html, out, placeholderPrefix));
}

/** Markdown（含 Obsidian 短代码/callout）→ HTML。 */
export function renderObsidianBody(markdown) {
    // 递归 callout body 时用不断递增的前缀（__SC_CALLOUT<n>_），避免嵌套 callout 的占位符重名。
    calloutSeq = 0;
    const out = [];
    const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
    // extractBlocks 内部处理 callout 时会调用带 __SC_CALLOUT_ 前缀的递归渲染
    const prepared = extractBlocks(markdown, lines, '__SC_', out);
    const html = marked.parse(prepared, { gfm: true, breaks: false, async: false });
    return transformWideImages(restorePlaceholders(html, out, '__SC_'));
}

/** Markdown / Obsidian 源文或摘要压成纯文本（与 src/lib/plain-excerpt.ts 规则一致，单测守卫）。 */
export function plainExcerptText(value) {
    const decodeEntities = (input) => String(input)
        .replace(/&nbsp;/gi, ' ')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&amp;/gi, '&');

    let text = String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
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

function estimateReadingTime(markdown) {
    const plain = deriveExcerpt(markdown, 100000);
    return Math.max(1, Math.round(plain.length / 300));
}

/** 解析一篇 Markdown 文件为站点 Post/Page 形状。 */
export function parseNoteFile(raw, options) {
    const { filePath, type = 'post', tagSlugs = {}, fallbackAuthor = null } = options || {};
    const { data, body } = parseFrontmatter(raw);
    const title = String(data.title ?? data.name ?? '').trim() || path.basename(filePath || 'untitled', '.md');
    const slug = String(data.slug ?? '').trim();
    if (!slug) throw new Error(`${filePath}: frontmatter 缺少 slug（URL 由 slug 锁定，缺失即拒绝）`);
    if (/[\s/?#]/.test(slug)) throw new Error(`${filePath}: slug 含有非法字符：${slug}`);
    // 路径穿越/控制字符防御：. 与 .. 会被当成目录，\u0000-\u001f/\u007f 会脏化 URL 与文件路径
    if (slug === '.' || slug === '..') throw new Error(`${filePath}: slug 不能是 . 或 ..`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(slug)) throw new Error(`${filePath}: slug 含有控制字符`);

    const draft = data.draft === true || String(data.draft).toLowerCase() === 'true';
    const status = data.status === undefined || data.status === null ? '' : String(data.status).trim().toLowerCase();
    const hiddenStatus = ['draft', 'private', 'unpublished', 'archived'].includes(status);
    const published = data.published === false ? false : true;
    const isDraft = draft || hiddenStatus || !published;

    const tags = normalizeStringList(data.tags);
    const places = normalizeStringList(data.places);
    const albums = normalizeStringList(data.albums);
    const internalTags = normalizeStringList(data.internal_tags);
    const fullwidth = data.fullwidth === true || String(data.fullwidth).toLowerCase() === 'true';

    const tagObjects = [];
    for (const name of tags) {
        const slugName = normalizeTagSlug(name, tagSlugs);
        tagObjects.push(buildTag(name, slugName, 'public'));
    }
    for (const place of places) {
        const name = `#地点-${place}`;
        tagObjects.push(buildTag(name, normalizeTagSlug(name, tagSlugs), 'internal'));
    }
    for (const album of albums) {
        const name = `#相册-${album}`;
        tagObjects.push(buildTag(name, normalizeTagSlug(name, tagSlugs), 'internal'));
    }
    for (const name of internalTags) {
        tagObjects.push(buildTag(name.startsWith('#') ? name : `#${name}`, normalizeTagSlug(name.startsWith('#') ? name : `#${name}`, tagSlugs), 'internal'));
    }
    if (fullwidth) {
        tagObjects.push(buildTag('#page-fullwidth', normalizeTagSlug('#page-fullwidth', tagSlugs), 'internal'));
    }

    const html = renderObsidianBody(body);
    const excerptRaw = plainExcerptText(data.excerpt ?? data.description ?? '');
    const excerpt = excerptRaw.length > 0 ? excerptRaw : deriveExcerpt(body);
    const publishedAt = normalizeDateValue(data.published_at ?? data.date ?? data.created_at) || null;
    const createdAt = normalizeDateValue(data.created_at ?? data.date ?? data.published_at) || publishedAt;
    const updatedAt = normalizeDateValue(data.updated_at ?? data.published_at ?? data.date) || createdAt;
    const readingTimeRaw = Number(data.reading_time);
    const readingTime = Number.isFinite(readingTimeRaw) && readingTimeRaw > 0 ? Math.round(readingTimeRaw) : estimateReadingTime(body);

    return {
        isDraft,
        status: hiddenStatus ? status : draft ? 'draft' : status || 'published',
        post: {
            id: String(data.ghost_id ?? data.id ?? `obsidian:${slug}`),
            slug,
            title,
            html,
            excerpt,
            feature_image: data.feature_image ?? null,
            feature_image_alt: data.feature_image_alt ?? null,
            feature_image_caption: data.feature_image_caption ?? null,
            published_at: publishedAt,
            updated_at: updatedAt,
            created_at: createdAt,
            reading_time: readingTime,
            tags: tagObjects,
            authors: fallbackAuthor ? [fallbackAuthor] : [],
            type
        }
    };
}

/** 递归列出目录下的 md 文件。 */
function listMarkdownFiles(dir) {
    if (!existsSync(dir)) return [];
    const out = [];
    for (const name of readdirSync(dir).sort()) {
        if (name.startsWith('.')) continue;
        const full = path.join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) out.push(...listMarkdownFiles(full));
        else if (name.toLowerCase().endsWith('.md')) out.push(full);
    }
    return out;
}

function locateBlogRoot(vaultDir) {
    const nested = path.join(vaultDir, '55-Blog');
    if (existsSync(nested)) return nested;
    return vaultDir;
}

/** 把 Post 压成 Ghost Tag.posts 里那种裁剪版（给标签页用）。 */
function trimPostForTag(post) {
    return {
        id: post.id,
        slug: post.slug,
        title: post.title,
        excerpt: post.excerpt,
        feature_image: post.feature_image,
        feature_image_alt: post.feature_image_alt,
        feature_image_caption: post.feature_image_caption,
        published_at: post.published_at,
        updated_at: post.updated_at,
        created_at: post.created_at,
        reading_time: post.reading_time,
        tags: post.tags,
        type: post.type
    };
}

function timeOf(post) {
    const t = Date.parse(post.published_at || post.created_at || '');
    return Number.isFinite(t) ? t : 0;
}

/**
 * 读取 Vault 并生成与 ghost.json 对齐的博客快照。
 * @param {{ vaultDir: string, tagSlugs?: Record<string,string>, includeDrafts?: boolean }} options
 */
export function buildBlogSnapshot(options) {
    const { vaultDir, tagSlugs = {}, tagRegistry = {}, includeDrafts = false } = options;
    const blogRoot = locateBlogRoot(vaultDir);
    const report = { blogRoot, posts: 0, pages: 0, skippedDrafts: [], skippedFiles: [], warnings: [], tagSlugsMissing: [] };

    const entries = [];
    // 年份目录 YYYY/*.md
    if (existsSync(blogRoot)) {
        for (const name of readdirSync(blogRoot).sort()) {
            if (name.startsWith('_') || name.startsWith('.')) continue;
            const full = path.join(blogRoot, name);
            if (!statSync(full).isDirectory()) continue;
            if (!/^\d{4}$/.test(name)) {
                report.skippedFiles.push({ path: name, reason: '非 YYYY 年份目录' });
                continue;
            }
            for (const file of listMarkdownFiles(full)) entries.push({ file, type: 'post' });
        }
        // _pages/*.md
        const pagesDir = path.join(blogRoot, '_pages');
        for (const file of listMarkdownFiles(pagesDir)) entries.push({ file, type: 'page' });
    } else {
        throw new Error(`找不到 Vault 博客目录：${blogRoot}`);
    }

    const seenSlugs = new Map();
    const posts = [];
    const pages = [];

    for (const { file, type } of entries) {
        const raw = readFileSync(file, 'utf8');
        let parsed;
        try {
            parsed = parseNoteFile(raw, { filePath: path.relative(blogRoot, file), type, tagSlugs });
        } catch (error) {
            throw new Error(`解析失败 ${path.relative(blogRoot, file)}：${error.message}`);
        }
        if (parsed.isDraft && !includeDrafts) {
            report.skippedDrafts.push({ slug: parsed.post.slug, path: path.relative(blogRoot, file), status: parsed.status });
            continue;
        }
        const slug = parsed.post.slug;
        if (seenSlugs.has(slug)) {
            throw new Error(`slug 唯一性校验失败（强校验）："${slug}" 同时出现在 ${seenSlugs.get(slug)} 与 ${path.relative(blogRoot, file)}`);
        }
        seenSlugs.set(slug, path.relative(blogRoot, file));
        if (type === 'page') pages.push(parsed.post);
        else posts.push(parsed.post);
    }

    // 全局标签表：口径与 Ghost tags 一致（只统计文章，不含页面；内部标签沿用旧 tag registry）
    const tagMap = new Map();
    for (const post of posts) {
        for (const tag of post.tags || []) {
            if (tag.visibility !== 'public') {
                const known = tagRegistry[tag.name];
                if (!known || known.visibility !== 'internal') continue;
            }
            let entry = tagMap.get(tag.slug);
            if (!entry) {
                entry = { id: tag.id, slug: tag.slug, name: tag.name, visibility: tag.visibility, count: { posts: 0 }, posts: [] };
                tagMap.set(tag.slug, entry);
            }
            entry.count.posts += 1;
            entry.posts.push(trimPostForTag(post));
        }
    }
    const tags = [...tagMap.values()].sort(
        (a, b) => b.count.posts - a.count.posts || a.name.localeCompare(b.name, 'zh-CN') || a.slug.localeCompare(b.slug)
    );
    for (const tag of tags) tag.posts.sort((a, b) => timeOf(b) - timeOf(a));

    // 稳定排序：与 Ghost 一样按发布时间倒序
    posts.sort((a, b) => timeOf(b) - timeOf(a) || String(a.slug).localeCompare(String(b.slug)));
    pages.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));

    report.posts = posts.length;
    report.pages = pages.length;
    report.tags = tags.length;
    report.publicTags = tags.filter((t) => t.visibility === 'public').length;

    return {
        snapshot: {
            source: 'obsidian',
            generatedAt: new Date().toISOString(),
            posts,
            pages,
            tags,
            meta: report
        },
        report
    };
}

export { renderMarkdownInternal as renderMarkdownForTest };
