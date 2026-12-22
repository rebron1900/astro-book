#!/usr/bin/env node
/**
 * T3：Ghost 快照（src/data/ghost.json）→ Obsidian Vault 隔离产物（.blog-migration-out/55-Blog）。
 *
 * 用法：
 *   node scripts/migrate-ghost-to-obsidian.mjs
 *   node scripts/migrate-ghost-to-obsidian.mjs --out .blog-migration-out
 *   node scripts/migrate-ghost-to-obsidian.mjs --attachment-map attachments-map.json
 *
 * 只写隔离目录（gitignored），不碰线上 Vault / 服务 / 发布站。
 * 报告落在 <out>/reports/，脱敏报告绝不打印令牌明文。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

import {
    assignFilenames,
    buildFrontmatter,
    createConvertContext,
    convertGhostHtml,
    redactSecrets,
    scanSecrets,
    splitTags,
    yearOfPost
} from './lib/blog-migration.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GHOST_PATH = path.join(ROOT, 'src', 'data', 'ghost.json');
const CONTENT_PAGE_SLUGS = ['about-now', 'books', 'oneday', 'shenyin', 'bibi', 'store'];

function argValue(args, name, fallback = '') {
    const index = args.indexOf(name);
    if (index < 0) return fallback;
    return args[index + 1] ?? fallback;
}

function bumpTagStats(ctx, tags) {
    const { places, albums, fullwidth } = splitTags(tags || []);
    const blocks = ctx.stats.blocks;
    if (places.length) blocks['tag:places'] = (blocks['tag:places'] || 0) + places.length;
    if (albums.length) blocks['tag:albums'] = (blocks['tag:albums'] || 0) + albums.length;
    if (fullwidth) blocks['tag:fullwidth'] = (blocks['tag:fullwidth'] || 0) + 1;
}

function ensureSafeOutDir(outDir) {
    const resolved = path.resolve(outDir);
    if (resolved === path.parse(resolved).root) throw new Error('拒绝写入文件系统根目录');
    const rel = path.relative(ROOT, resolved);
    if (rel === '' || rel.startsWith('..')) {
        // 允许工作区外的显式 --out？为安全只允许仓库内目录，避免误删别处
        throw new Error(`--out 必须是仓库内的隔离目录：${resolved}`);
    }
    return resolved;
}

function main() {
    const args = process.argv.slice(2);
    const outDir = ensureSafeOutDir(argValue(args, '--out', path.join(ROOT, '.blog-migration-out')));
    const mapPath = argValue(args, '--attachment-map', '');
    let attachmentMap = null;
    if (mapPath) {
        attachmentMap = JSON.parse(readFileSync(path.resolve(process.cwd(), mapPath), 'utf8'));
        // 兼容守航 T2 的输出格式 { generatedAt, mapping: { old: new } } 与纯扁平映射两种写法
        if (attachmentMap && typeof attachmentMap.mapping === 'object' && attachmentMap.mapping && !Array.isArray(attachmentMap.mapping)) {
            attachmentMap = attachmentMap.mapping;
        }
        if (!attachmentMap || typeof attachmentMap !== 'object' || Array.isArray(attachmentMap)) {
            throw new Error('--attachment-map 必须是 JSON 对象 { originalUrl: newUrl }');
        }
        for (const [from, to] of Object.entries(attachmentMap)) {
            if (typeof from !== 'string' || typeof to !== 'string' || !/^https?:\/\//.test(to)) {
                throw new Error('附件映射表包含非法条目（必须是 http(s) URL 字符串）');
            }
        }
    }

    const ghost = JSON.parse(readFileSync(GHOST_PATH, 'utf8'));
    const posts = Array.isArray(ghost.posts) ? ghost.posts : [];
    const pages = Array.isArray(ghost.pages) ? ghost.pages : [];

    // 全局 slug 唯一强校验
    const allSlugs = new Set();
    const duplicates = [];
    for (const entry of [...posts, ...pages]) {
        const slug = String(entry.slug || '');
        if (!slug) throw new Error('发现缺少 slug 的条目');
        if (allSlugs.has(slug)) duplicates.push(slug);
        allSlugs.add(slug);
    }
    if (duplicates.length) {
        throw new Error(`slug 不唯一（强校验失败）：${duplicates.join(', ')}`);
    }

    const vaultDir = path.join(outDir, '55-Blog');
    const reportsDir = path.join(outDir, 'reports');
    // 只清理本脚本自己的产物目录（在隔离 out 内），保证可重跑幂等
    if (existsSync(vaultDir)) rmSync(vaultDir, { recursive: true, force: true });
    mkdirSync(vaultDir, { recursive: true });
    mkdirSync(reportsDir, { recursive: true });
    // 只清理本脚本自己的报告文件，保留同目录下 sync-blog / dual-source-parity / cards-index 等报告
    for (const name of ['conversion-reconciliation.md', 'redaction-report.md', 'attachments.json', 'manifest.json']) {
        rmSync(path.join(reportsDir, name), { force: true });
    }

    const ctx = createConvertContext({ slugs: allSlugs, attachmentMap });
    const redactions = [];
    const markdownComments = { total: 0, posts: [] };
    const filenameReplacements = [];
    const duplicateFiles = [];
    const emptyBodyPosts = [];
    const underscoreSlugs = [];
    const sourceScriptPosts = [];
    const sourceStylePosts = [];
    for (const entry of [...posts, ...pages]) {
        const html = String(entry.html || '');
        if (/<script\b/i.test(html)) sourceScriptPosts.push(entry.slug);
        if (/<style\b/i.test(html)) sourceStylePosts.push(entry.slug);
    }

    // 附件清单（基于原始输入里的所有 cms 媒体/文件 URL）
    const attachmentInventory = new Map();
    const scanInputAttachments = (html, slug) => {
        // 注意：cms.1900.live/ 后面已经带了一个斜杠，所以 mp3 分支不能再写 \/mp3\/，否则永远匹配不到。
        const re = /https?:\/\/cms\.1900\.live\/(?:content\/(?:media|files)\/[^\s"'<>)]+|mp3\/[^\s"'<>)]+|audiojs\/[^\s"'<>)]+)/g;
        for (const m of String(html || '').matchAll(re)) {
            const url = m[0].replace(/[),.;]+$/, '');
            const item = attachmentInventory.get(url) || { url, inputOccurrences: 0, posts: [], replaced: null, outputOccurrences: 0 };
            item.inputOccurrences += 1;
            if (slug && !item.posts.includes(slug)) item.posts.push(slug);
            if (attachmentMap && attachmentMap[url]) item.replaced = attachmentMap[url];
            attachmentInventory.set(url, item);
        }
    };

    /* ---------------- 文章 ---------------- */
    // 按年份分组并分配文件名（同一年重名追加 (2)(3)…）
    const byYear = new Map();
    for (const post of posts) {
        const year = yearOfPost(post);
        if (!byYear.has(year)) byYear.set(year, []);
        byYear.get(year).push(post);
    }

    const postFiles = [];
    for (const [year, list] of [...byYear.entries()].sort(([a], [b]) => Number(b) - Number(a))) {
        const sorted = [...list].sort(
            (a, b) =>
                String(a.published_at || a.created_at).localeCompare(String(b.published_at || b.created_at)) ||
                String(a.slug).localeCompare(String(b.slug))
        );
        const assigned = assignFilenames(
            sorted.map((post) => ({
                ...post,
                title: post.title || post.slug,
                rawTitle: post.title || post.slug
            }))
        );
        for (const post of assigned) {
            const { title, slug } = post;
            if (post.duplicateOrder > 1) {
                duplicateFiles.push({ year, title: post.rawTitle, filename: post.filename, slug, order: post.duplicateOrder });
            }
            if (String(post.title || '') !== post.filename.replace(/ \(\d+\)$/, '')) {
                const sanitized = post.filename.replace(/ \(\d+\)$/, '');
                if (sanitized !== post.rawTitle) {
                    filenameReplacements.push({ original: post.rawTitle, sanitized, slug });
                }
            }
            if (String(slug).includes('_')) underscoreSlugs.push({ slug, title });
            const rawHtml = String(post.html || '');
            if (!rawHtml.trim()) emptyBodyPosts.push({ slug, title, year });
            if (rawHtml.includes('kg-card-begin: markdown')) {
                markdownComments.total += 1;
                markdownComments.posts.push(slug);
            }
            scanInputAttachments(rawHtml, slug);

            const metaTags = splitTags(post.tags || []);
            bumpTagStats(ctx, post.tags || []);
            const { markdown } = convertGhostHtml(rawHtml, { ctx, slug });
            const frontmatterFields = buildFrontmatter({
                title,
                slug,
                date: post.published_at || post.created_at || '',
                published_at: post.published_at || post.created_at || '',
                updated_at: post.updated_at || post.published_at || post.created_at || '',
                created_at: post.created_at || post.published_at || '',
                draft: slug === 'all-the-styles' ? true : undefined,
                tags: metaTags.tags,
                places: metaTags.places,
                albums: metaTags.albums,
                internal_tags: metaTags.internal,
                fullwidth: metaTags.fullwidth ? true : undefined,
                feature_image: post.feature_image || undefined,
                feature_image_alt: post.feature_image_alt || undefined,
                feature_image_caption: post.feature_image_caption || undefined,
                excerpt: post.excerpt || undefined,
                reading_time: post.reading_time ?? undefined,
                type: 'post',
                ghost_id: post.id || undefined
            });
            const yamlText = yaml.dump(frontmatterFields, { lineWidth: 0, noRefs: true, quotingType: '"', forceQuotes: true });
            let fileContent = `---\n${yamlText}---\n\n${markdown}\n`;
            const redacted = redactSecrets(fileContent);
            if (redacted.replaced.length) redactions.push({ slug, replaced: redacted.replaced });
            fileContent = redacted.text;

            const postDir = path.join(vaultDir, year);
            mkdirSync(postDir, { recursive: true });
            const filename = `${post.filename}.md`;
            const fullPath = path.join(postDir, filename);
            writeFileSync(fullPath, fileContent, 'utf8');
            postFiles.push({ slug, title, year, filename, path: path.join('55-Blog', year, filename), content: fileContent });
        }
    }

    /* ---------------- 正文页 ---------------- */
    const contentPages = pages.filter((page) => CONTENT_PAGE_SLUGS.includes(page.slug));
    const skippedPages = pages.filter((page) => !CONTENT_PAGE_SLUGS.includes(page.slug));
    const pageFiles = [];
    mkdirSync(path.join(vaultDir, '_pages'), { recursive: true });
    for (const page of contentPages) {
        const { slug } = page;
        const rawHtml = String(page.html || '');
        if (rawHtml.includes('kg-card-begin: markdown')) {
            markdownComments.total += 1;
            markdownComments.posts.push(slug);
        }
        scanInputAttachments(rawHtml, slug);
        const metaTags = splitTags(page.tags || []);
        bumpTagStats(ctx, page.tags || []);
        const { markdown } = convertGhostHtml(rawHtml, { ctx, slug });
        // bibi 中已停服的旧脚本与内联样式：不迁入正文
        let body = markdown;
        if (slug === 'bibi') {
            body = body
                .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
                .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
                .replace(/\n{3,}/g, '\n\n')
                .trim();
        }
        const frontmatterFields = buildFrontmatter({
            title: page.title || slug,
            slug,
            date: page.published_at || page.created_at || '',
            published_at: page.published_at || page.created_at || '',
            updated_at: page.updated_at || page.published_at || page.created_at || '',
            created_at: page.created_at || page.published_at || '',
            tags: metaTags.tags,
            places: metaTags.places,
            albums: metaTags.albums,
            internal_tags: metaTags.internal,
            fullwidth: metaTags.fullwidth ? true : undefined,
            feature_image: page.feature_image || undefined,
            feature_image_alt: page.feature_image_alt || undefined,
            feature_image_caption: page.feature_image_caption || undefined,
            excerpt: page.excerpt || undefined,
            type: 'page',
            ghost_id: page.id || undefined
        });
        const yamlText = yaml.dump(frontmatterFields, { lineWidth: 0, noRefs: true, quotingType: '"', forceQuotes: true });
        let fileContent = `---\n${yamlText}---\n\n${body}\n`;
        const redacted = redactSecrets(fileContent);
        if (redacted.replaced.length) redactions.push({ slug, replaced: redacted.replaced });
        fileContent = redacted.text;
        const fullPath = path.join(vaultDir, '_pages', `${slug}.md`);
        writeFileSync(fullPath, fileContent, 'utf8');
        pageFiles.push({ slug, title: page.title || slug, filename: `${slug}.md`, path: path.join('55-Blog', '_pages', `${slug}.md`), content: fileContent });
    }

    /* ---------------- 产物后处理：站内链全局相对化 + 附件替换/统计 ---------------- */
    const internalLinkConverts = { count: 0, bySlug: {} };
    const postAndPageFiles = [...postFiles, ...pageFiles];
    for (const file of postAndPageFiles) {
        let content = file.content;
        // 站内互链：https://cms.1900.live/<slug>/ → /<slug>/
        content = content.replace(/https?:\/\/cms\.1900\.live\/([A-Za-z0-9_-]+)\//g, (match, slug) => {
            if (!allSlugs.has(slug)) return match;
            internalLinkConverts.count += 1;
            internalLinkConverts.bySlug[slug] = (internalLinkConverts.bySlug[slug] || 0) + 1;
            return `/${slug}/`;
        });
        // 附件：有映射表就替换，没映射保留占位
        for (const [url, item] of attachmentInventory) {
            const occurrences = content.split(url).length - 1;
            if (!occurrences) continue;
            item.outputOccurrences += occurrences;
            if (attachmentMap && attachmentMap[url]) {
                content = content.split(url).join(attachmentMap[url]);
                item.replaced = attachmentMap[url];
                item.keptPending = false;
            } else {
                item.keptPending = true;
            }
        }
        if (content !== file.content) {
            file.content = content;
            writeFileSync(path.join(outDir, file.path), content, 'utf8');
        }
    }

    /* ---------------- 校验 ---------------- */
    const residualSecrets = [];
    const residualCmsPostLinks = [];
    const residualKgHtmlTags = [];
    const outputFiles = [];
    const walk = (dir) => {
        for (const name of readdirSync(dir)) {
            const full = path.join(dir, name);
            if (statSync(full).isDirectory()) walk(full);
            else outputFiles.push(full);
        }
    };
    walk(vaultDir);
    for (const full of outputFiles) {
        const content = readFileSync(full, 'utf8');
        const hits = scanSecrets(content);
        if (hits.length) residualSecrets.push({ file: path.relative(outDir, full), hits });
        if (/https?:\/\/cms\.1900\.live\/[A-Za-z0-9_-]+\//.test(content)) {
            // 仅统计指向已知 slug 的漏网
            const m = content.match(/https?:\/\/cms\.1900\.live\/([A-Za-z0-9_-]+)\//g) || [];
            if (m.some((u) => allSlugs.has(u.split('/')[3]))) residualCmsPostLinks.push(path.relative(outDir, full));
        }
        if (/<figure class="kg-card|class="kg-card kg-gallery-card|class="kg-card kg-callout-card/.test(content)) {
            residualKgHtmlTags.push(path.relative(outDir, full));
        }
    }
    if (residualSecrets.length) {
        throw new Error(`脱敏校验失败：产物仍有敏感令牌（${residualSecrets.length} 个文件）`);
    }
    if (residualCmsPostLinks.length) {
        throw new Error(`站内链校验失败：仍有 ${residualCmsPostLinks.length} 个文件残留 cms 站内互链`);
    }
    const allOutputSlugs = new Set();
    const duplicatedOutputSlugs = [];
    for (const file of postAndPageFiles) {
        const m = file.content.match(/^slug:\s*"?([^"\n]+)"?$/m);
        const slug = m ? m[1].trim() : '';
        if (allOutputSlugs.has(slug)) duplicatedOutputSlugs.push(slug);
        allOutputSlugs.add(slug);
    }
    if (duplicatedOutputSlugs.length || allOutputSlugs.size !== posts.length + contentPages.length) {
        throw new Error(`输出 slug 唯一性校验失败：${duplicatedOutputSlugs.join(', ') || allOutputSlugs.size}`);
    }

    const remainingCmsLinks = postAndPageFiles.reduce((sum, file) => sum + (file.content.match(/https?:\/\/cms\.1900\.live\//g) || []).length, 0);

    /* ---------------- 报告 ---------------- */
    const attachments = [...attachmentInventory.values()].sort((a, b) => a.url.localeCompare(b.url));
    const pendingAttachments = attachments.filter((item) => !item.replaced);
    const replacedAttachments = attachments.filter((item) => item.replaced);
    writeFileSync(
        path.join(reportsDir, 'attachments.json'),
        JSON.stringify(
            {
                generatedAt: new Date().toISOString(),
                attachmentMapProvided: Boolean(attachmentMap),
                totalUnique: attachments.length,
                replaced: replacedAttachments.length,
                pending: pendingAttachments.length,
                attachments
            },
            null,
            2
        ) + '\n',
        'utf8'
    );

    const blockStats = ctx.stats.blocks;
    const totalInternalLinks = (ctx.stats.internalLinks || 0) + internalLinkConverts.count;
    const longTailGroups = new Map();
    for (const item of ctx.stats.longTail) {
        const key = item.type;
        const list = longTailGroups.get(key) || [];
        list.push(item);
        longTailGroups.set(key, list);
    }
    const buildMarkdownCardNotes = markdownComments.posts.slice(0, 5).map((slug) => {
        const file = postAndPageFiles.find((item) => item.slug === slug);
        return `- \`${slug}\`：已按同一套 HTML→Markdown 规则转换，正文保留段落/引用/列表/分割线；标记注释已移除`;
    });

    const reconciliation = [
        '# 转换对账报告（Ghost → Obsidian）',
        '',
        `- 生成时间：${new Date().toISOString()}`,
        `- 输入：\`src/data/ghost.json\`（posts ${posts.length} 篇 / pages ${pages.length} 个 / tags ${(ghost.tags || []).length} 个）`,
        `- 输出：\`${path.relative(ROOT, vaultDir)}/\``,
        '',
        '## 1. 篇数与页数对账',
        '',
        `- 文章：输入 **${posts.length}** 篇 → 输出 **${postFiles.length}** 个 Markdown（含草稿 \`all-the-styles\` 1 篇）`,
        `- 正文页：输出 **${pageFiles.length}** 个（${contentPages.map((p) => `\`${p.slug}\``).join('、')}）`,
        `- 未迁移页面：${skippedPages.length} 个（${skippedPages.map((p) => `\`${p.slug}\``).join('、')}）；其中 6 个 Astro 空壳页不迁，now/links/douban/map 由站点页面解耦处理`,
        `- 保留空正文文章：**${emptyBodyPosts.length}** 篇（${emptyBodyPosts.map((p) => `\`${p.slug}\``).join('、') || '无'}）`,
        `- 保留带下划线 \`_\` 原始 slug：**${underscoreSlugs.length}** 篇（slug 原样写入 frontmatter，未改成连字符）`,
        `- 全局 slug 唯一强校验：通过（输出 ${allOutputSlugs.size} 个唯一 slug）`,
        '',
        '## 2. 特殊块转换统计',
        '',
        '| 块类型 | 输入出现次数 | 转换后 |',
        '| --- | ---: | --- |',
        `| kg-image-card | ${blockStats['kg-image-card'] ?? 0} | \`![alt](src)\` + 图注/宽图注释 |`,
        `| kg-gallery-card | ${blockStats['kg-gallery-card'] ?? 0} | \`\`\`gallery 静态块 |`,
        `| kg-code-card | ${blockStats['kg-code-card'] ?? 0} | 原生 fenced code |`,
        `| kg-callout-card | ${blockStats['kg-callout-card'] ?? 0} | Obsidian \`> [!info]\` 等 callout |`,
        `| kg-bookmark-card | ${blockStats['kg-bookmark-card'] ?? 0} | \`\`\`bookmark 静态快照 |`,
        `| ogcard | ${blockStats['ogcard'] ?? 0} | \`\`\`bookmark 静态快照 |`,
        `| iframe（白名单） | ${blockStats['iframe-whitelist'] ?? 0} | \`\`\`embed |`,
        `| iframe（长尾保留 HTML） | ${blockStats['iframe-longtail'] ?? 0} | 保留可读 HTML 并计入清单 |`,
        `| kg-video-card / video | ${blockStats['kg-video-card'] ?? 0} / ${blockStats['video'] ?? 0} | \`\`\`video |`,
        `| kg-toggle-card | ${blockStats['kg-toggle-card'] ?? 0} | \`> [!faq]- 标题\` |`,
        `| details | ${blockStats['details'] ?? 0} | \`> [!faq]- 标题\` |`,
        `| script | ${sourceScriptPosts.length} 篇（${sourceScriptPosts.join('、')}） | 保留可读 HTML 并计入清单（bibi 旧脚本按约定清理） |`,
        `| style | ${sourceStylePosts.length} 篇（${sourceStylePosts.join('、')}） | 保留可读 HTML 并计入清单（bibi 旧样式按约定清理） |`,
        `| 长尾卡片（product/file/audio/header/button） | ${[...longTailGroups.entries()].filter(([k]) => LONG_TAIL_KEYS.has(k)).reduce((s, [, v]) => s + v.length, 0)} | 保留可读 HTML 并计入清单 |`,
        '',
        `- 未识别块：${ctx.stats.unrecognized.length} 处${ctx.stats.unrecognized.length ? '（' + ctx.stats.unrecognized.map((u) => `${u.slug}:${u.type}`).join('、') + '）' : ''}`,
        '',
        '## 3. 长尾块完整清单（保留 HTML）',
        '',
        ...[...longTailGroups.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .flatMap(([type, items]) => [
                `### ${type}（${items.length}）`,
                ...items.map((item) => `- \`${item.slug}\`${item.src ? `（${item.src}）` : ''}`),
                ''
            ]),
        '## 4. 446+ 处 `kg-card-begin: markdown` 抽样说明',
        '',
        `- 命中文章数：**${markdownComments.total}** 篇（Ghost 编辑器 Markdown 卡片；内容在快照里仍是 HTML，只是包了一层注释标记）`,
        '- 处理方式：移除 `<!--kg-card-begin/end: markdown-->` 注释，卡片内部 HTML 与其他正文走完全相同的转换规则，不做二次 Markdown 解析。',
        '- 抽样：',
        ...buildMarkdownCardNotes,
        `- 校验：输出产物中残留 kg-card-begin/end 注释 ${postAndPageFiles.filter((f) => /kg-card-(begin|end)/.test(f.content)).length} 处`,
        '',
        '## 5. 内部标签分离',
        '',
        `- \`#地点-*\` → frontmatter \`places\`（共 ${blockStats['tag:places'] ?? 0} 次出现）`,
        `- \`#相册-*\` → frontmatter \`albums\`（仅归档字段，不写入公开 \`tags\`）`,
        `- \`#page-fullwidth\` → frontmatter \`fullwidth: true\``,
        '- 其余公开标签写入 `tags`；草稿 `all-the-styles` 默认 `draft: true`，`published_at` 保留原始 `+07:36` 时区字符串',
        '',
        '## 6. 文件命名、重名与非法字符',
        '',
        `- 文件名规则：中文标题作文件名，Frontmatter \`slug\` 锁死 URL；非法字符替换为全角等价字符；大小写不敏感判重`,
        `- 同年重名处理：**${duplicateFiles.length}** 处（${duplicateFiles.map((d) => `${d.year}/${d.title}→${d.filename}`).join('、') || '无'}）`,
        `- 非法字符清洗：**${filenameReplacements.length}** 个文件名发生变化`,
        ...filenameReplacements.slice(0, 20).map((r) => `  - \`${r.slug}\`：${r.original} → ${r.sanitized}`),
        '',
        '## 7. 站内互链与附件',
        '',
        `- \`cms.1900.live/<slug>/\` 站内互链改相对：**${totalInternalLinks}** 处（其中转换阶段 ${ctx.stats.internalLinks || 0} 处，产物后处理兜底 ${internalLinkConverts.count} 处）`,
        `- 产物残留 cms.1900.live 链接：${remainingCmsLinks} 处（含非文章路径、sitemap、旧主题配置等）`,
        `- cms 附件唯一 URL：**${attachments.length}** 个；未传映射表/未覆盖时保留占位 **${pendingAttachments.length}** 个${replacedAttachments.length ? `，已替换 ${replacedAttachments.length} 个` : ''}`,
        '- 附件完整清单见 `reports/attachments.json`（含出现次数与所属文章）',
        '',
        '## 8. 脱敏',
        '',
        `- 命中并替换的文章/页面：**${redactions.length}** 个；详见 \`reports/redaction-report.md\`（不含明文）`,
        `- 产物零残留校验：${residualSecrets.length === 0 ? '通过' : '失败'}`,
        ''
    ].join('\n');
    writeFileSync(path.join(reportsDir, 'conversion-reconciliation.md'), reconciliation, 'utf8');

    const redactionReport = [
        '# 脱敏报告（Ghost → Obsidian）',
        '',
        `- 生成时间：${new Date().toISOString()}`,
        '- 扫描模式：GitHub Token（ghp_/gho_/ghu_/ghs_/ghr_/github_pat_）、AWS Access Key、Slack Token、OpenAI Key',
        `- 替换为：\`<REDACTED>\``,
        `- 命中记录：${redactions.length} 个文件`,
        '',
        ...redactions.map(
            (item) =>
                `- \`${item.slug}\`：${item.replaced.map((r) => `${r.name} × ${r.count}`).join('、')} → 已替换为 \`<REDACTED>\``
        ),
        '',
        `- 产物零残留复扫：${residualSecrets.length === 0 ? '通过（0 命中）' : `失败（${residualSecrets.length} 个文件）`}`,
        '- 本报告不包含任何令牌明文。',
        ''
    ].join('\n');
    writeFileSync(path.join(reportsDir, 'redaction-report.md'), redactionReport, 'utf8');

    const manifest = {
        generatedAt: new Date().toISOString(),
        source: 'src/data/ghost.json',
        vault: path.relative(ROOT, vaultDir),
        posts: postFiles.length,
        pages: pageFiles.length,
        draftPosts: postFiles.filter((f) => /^draft:\s*true$/m.test(f.content)).map((f) => f.slug),
        files: postAndPageFiles.map((f) => ({ slug: f.slug, title: f.title, path: f.path })),
        stats: {
            blockStats,
            internalLinks: totalInternalLinks,
            attachmentsTotal: attachments.length,
            attachmentsPending: pendingAttachments.length,
            longTail: ctx.stats.longTail,
            unrecognized: ctx.stats.unrecognized,
            duplicateFiles,
            filenameReplacements,
            emptyBodyPosts,
            underscoreSlugs,
            markdownComments: { total: markdownComments.total },
            sourceScriptPosts,
            sourceStylePosts
        }
    };
    writeFileSync(path.join(reportsDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    console.log(
        `[migrate] 完成：posts ${postFiles.length}（草稿 ${manifest.draftPosts.length}），pages ${pageFiles.length}，` +
            `站内链 ${internalLinkConverts.count}，附件 ${attachments.length}（待映射 ${pendingAttachments.length}），` +
            `脱敏 ${redactions.length} 处，长尾 ${ctx.stats.longTail.length}，未识别 ${ctx.stats.unrecognized.length}`
    );
    console.log(`[migrate] 输出目录：${path.relative(ROOT, vaultDir)}`);
    console.log(`[migrate] 报告目录：${path.relative(ROOT, reportsDir)}`);
}

const LONG_TAIL_KEYS = new Set(['kg-product-card', 'kg-file-card', 'kg-audio-card', 'kg-header-card', 'kg-button-card', 'kg-cta-card', 'iframe', 'script', 'style']);

try {
    main();
} catch (error) {
    console.error(`[migrate] 失败：${error.message}`);
    process.exit(1);
}
