/**
 * Obsidian 博客 Frontmatter 解析、组装与基础字段归一化。
 */
import path from 'node:path';
import yaml from 'js-yaml';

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

/** 组装 Obsidian YAML frontmatter（去除空值字段，保持原字段顺序）。 */
export function buildFrontmatter(fields) {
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

export function normalizeDateValue(value) {
    if (value === undefined || value === null || value === '') return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        const iso = value.toISOString();
        return iso.replace('.000Z', 'Z');
    }
    return String(value);
}

export function normalizeStringList(value) {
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

export function normalizeTagSlug(name, tagSlugs) {
    if (tagSlugs[name]) return tagSlugs[name];
    const clean = String(name)
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9\u4e00-\u9fff_-]/g, '')
        .replace(/^-+|-+$/g, '');
    return clean || `tag-${Buffer.from(String(name)).toString('hex').slice(0, 12)}`;
}

export function buildTag(name, slug, visibility, idPrefix = 'tag:') {
    return { id: `${idPrefix}${slug}`, slug, name, visibility };
}

/** 只读 frontmatter 头：title / slug / draft 状态 / 别名。 */
export function readNoteHeader(raw, filePath) {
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
    const aliases = normalizeStringList(data.aliases);
    return {
        data,
        body,
        title,
        slug,
        isDraft,
        status: hiddenStatus ? status : draft ? 'draft' : status || 'published',
        aliases
    };
}
