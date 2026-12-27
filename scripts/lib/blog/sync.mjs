/**
 * Obsidian Vault `55-Blog/` 扫描、双向链接解析与博客快照构建。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { linkKeysForPath, normalizeWikiKey } from '../wikilink.mjs';
import {
    buildTag,
    normalizeDateValue,
    normalizeStringList,
    normalizeTagSlug,
    readNoteHeader
} from './frontmatter.mjs';
import { deriveExcerpt, estimateReadingTime, plainExcerptText, renderObsidianBody } from './markdown.mjs';

/** 解析一篇 Markdown 文件为站点 Post/Page 形状。 */
export function parseNoteFile(raw, options) {
    const { filePath, type = 'post', tagSlugs = {}, fallbackAuthor = null, resolveWikiLink } = options || {};
    const { data, body, title, slug, isDraft, status } = readNoteHeader(raw, filePath);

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
        const fullName = name.startsWith('#') ? name : `#${name}`;
        tagObjects.push(buildTag(fullName, normalizeTagSlug(fullName, tagSlugs), 'internal'));
    }
    if (fullwidth) {
        tagObjects.push(buildTag('#page-fullwidth', normalizeTagSlug('#page-fullwidth', tagSlugs), 'internal'));
    }

    const html = renderObsidianBody(body, { resolveWikiLink });
    const excerptRaw = plainExcerptText(data.excerpt ?? data.description ?? '');
    const excerpt = excerptRaw.length > 0 ? excerptRaw : deriveExcerpt(body);
    const publishedAt = normalizeDateValue(data.published_at ?? data.date ?? data.created_at) || null;
    const createdAt = normalizeDateValue(data.created_at ?? data.date ?? data.published_at) || publishedAt;
    const updatedAt = normalizeDateValue(data.updated_at ?? data.published_at ?? data.date) || createdAt;
    const readingTimeRaw = Number(data.reading_time);
    const readingTime = Number.isFinite(readingTimeRaw) && readingTimeRaw > 0 ? Math.round(readingTimeRaw) : estimateReadingTime(body);

    return {
        isDraft,
        status,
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

function listBlogEntries(blogRoot) {
    const entries = [];
    const skippedFiles = [];
    if (!existsSync(blogRoot)) throw new Error(`找不到 Vault 博客目录：${blogRoot}`);
    for (const name of readdirSync(blogRoot).sort()) {
        if (name.startsWith('_') || name.startsWith('.')) continue;
        const full = path.join(blogRoot, name);
        if (!statSync(full).isDirectory()) continue;
        if (!/^\d{4}$/.test(name)) {
            skippedFiles.push({ path: name, reason: '非 YYYY 年份目录' });
            continue;
        }
        for (const file of listMarkdownFiles(full)) entries.push({ file, type: 'post' });
    }
    const pagesDir = path.join(blogRoot, '_pages');
    for (const file of listMarkdownFiles(pagesDir)) entries.push({ file, type: 'page' });
    return { entries, skippedFiles };
}

function buildBlogLinkTargets(records, blogRoot, vaultDir) {
    const targets = new Map();
    const add = (raw, target) => {
        const key = normalizeWikiKey(raw);
        if (key && !targets.has(key)) targets.set(key, target);
    };
    const secondary = [];
    for (const record of records) {
        const target = { slug: record.header.slug, title: record.header.title, kind: record.type };
        const relRoot = path.relative(blogRoot, record.file).replace(/\\/g, '/');
        const relVault = path.relative(vaultDir, record.file).replace(/\\/g, '/');
        for (const rel of [relRoot, relVault]) {
            for (const key of linkKeysForPath(rel)) add(key, target);
        }
        secondary.push({ record, target });
    }
    for (const { record, target } of secondary) {
        add(record.header.slug, target);
        add(record.header.title, target);
        for (const alias of record.header.aliases) add(alias, target);
    }
    return targets;
}

function buildGardenLinkTargets(linkMap, route = '/garden') {
    const targets = new Map();
    const notes = linkMap?.notes ?? [];
    const byId = new Map(notes.map((note) => [note.id, note]));
    for (const [key, id] of Object.entries(linkMap?.keys ?? {})) {
        const note = byId.get(id);
        if (!note) continue;
        const normalized = normalizeWikiKey(key);
        if (!normalized || targets.has(normalized)) continue;
        targets.set(normalized, {
            kind: 'garden',
            id,
            title: String(note.title ?? '').trim() || id,
            href: id === 'index' ? `${route}/` : `${route}/${id}/`
        });
    }
    return targets;
}

/**
 * 花园同步用：从 Vault 的 `55-Blog/` 收集已发布博客的公开链接键表。
 */
export function collectPublishedBlogLinks(vaultDir) {
    const links = new Map();
    try {
        const blogRoot = locateBlogRoot(vaultDir);
        if (!existsSync(blogRoot)) return links;
        const { entries } = listBlogEntries(blogRoot);
        const records = [];
        const seen = new Set();
        for (const { file, type } of entries) {
            try {
                const raw = readFileSync(file, 'utf8');
                const header = readNoteHeader(raw, path.relative(blogRoot, file));
                if (header.isDraft || !header.slug) continue;
                if (seen.has(header.slug)) continue;
                seen.add(header.slug);
                records.push({ file, type, header });
            } catch {
                /* 单篇坏文件不阻断花园同步 */
            }
        }
        for (const [key, target] of buildBlogLinkTargets(records, blogRoot, vaultDir)) links.set(key, target);
    } catch {
        /* 没有博客目录时按空表处理 */
    }
    return links;
}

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
 */
export function buildBlogSnapshot(options) {
    const {
        vaultDir,
        tagSlugs = {},
        tagRegistry = {},
        includeDrafts = false,
        gardenLinkMap = null,
        gardenRoute = '/garden'
    } = options;
    const blogRoot = locateBlogRoot(vaultDir);
    const report = {
        blogRoot,
        posts: 0,
        pages: 0,
        skippedDrafts: [],
        skippedFiles: [],
        warnings: [],
        tagSlugsMissing: [],
        links: { blog: 0, garden: 0 }
    };

    const { entries, skippedFiles } = listBlogEntries(blogRoot);
    report.skippedFiles.push(...skippedFiles);

    const seenSlugs = new Map();
    const records = [];
    for (const { file, type } of entries) {
        const raw = readFileSync(file, 'utf8');
        const relPath = path.relative(blogRoot, file);
        let header;
        try {
            header = readNoteHeader(raw, relPath);
        } catch (error) {
            throw new Error(`解析失败 ${relPath}：${error.message}`);
        }
        if (header.isDraft && !includeDrafts) {
            report.skippedDrafts.push({ slug: header.slug, path: relPath, status: header.status });
            continue;
        }
        if (seenSlugs.has(header.slug)) {
            throw new Error(`slug 唯一性校验失败（强校验）："${header.slug}" 同时出现在 ${seenSlugs.get(header.slug)} 与 ${relPath}`);
        }
        seenSlugs.set(header.slug, relPath);
        records.push({ file, type, raw, header, relPath });
    }

    const blogTargets = buildBlogLinkTargets(records, blogRoot, vaultDir);
    const gardenTargets = buildGardenLinkTargets(gardenLinkMap, gardenRoute);
    const posts = [];
    const pages = [];

    for (const record of records) {
        const outbound = { garden: new Set(), blog: new Set() };
        const resolveWikiLink = (link) => {
            const key = normalizeWikiKey(link.target);
            if (!key) return null;
            const blogHit = blogTargets.get(key);
            if (blogHit) {
                if (blogHit.slug !== record.header.slug) outbound.blog.add(blogHit.slug);
                return { kind: 'blog', href: `/${blogHit.slug}/`, slug: blogHit.slug, title: blogHit.title };
            }
            const gardenHit = gardenTargets.get(key);
            if (gardenHit) {
                outbound.garden.add(gardenHit.id);
                return { kind: 'garden', href: gardenHit.href, id: gardenHit.id, title: gardenHit.title };
            }
            return null;
        };
        let parsed;
        try {
            parsed = parseNoteFile(record.raw, {
                filePath: record.relPath,
                type: record.type,
                tagSlugs,
                resolveWikiLink
            });
        } catch (error) {
            throw new Error(`解析失败 ${record.relPath}：${error.message}`);
        }
        parsed.post.outbound = { garden: [...outbound.garden].sort(), blog: [...outbound.blog].sort() };
        report.links.garden += outbound.garden.size;
        report.links.blog += outbound.blog.size;
        if (record.type === 'page') pages.push(parsed.post);
        else posts.push(parsed.post);
    }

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
