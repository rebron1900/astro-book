#!/usr/bin/env node
/**
 * T4：把 Obsidian Vault 的 55-Blog 解析成站点内容快照 src/data/blog-obsidian.json。
 *
 * 用法：
 *   node scripts/sync-blog.mjs
 *   BLOG_VAULT_DIR=/path/to/vault node scripts/sync-blog.mjs
 *   node scripts/sync-blog.mjs --vault /path/to/vault --out src/data/blog-obsidian.json
 *
 * 成功写盘并输出摘要；frontmatter 缺 slug / slug 冲突（强校验）直接失败退出 1。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBlogSnapshot } from './lib/blog-sync.mjs';
import { validateBlogIntegrity } from './lib/blog-integrity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function argValue(args, name) {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : '';
}

function main() {
    const args = process.argv.slice(2);
    const vaultDir = path.resolve(
        process.cwd(),
        argValue(args, '--vault') || process.env.BLOG_VAULT_DIR || path.join(ROOT, '.blog-migration-out')
    );
    const outFile = path.resolve(
        process.cwd(),
        argValue(args, '--out') || path.join(ROOT, 'src', 'data', 'blog-obsidian.json')
    );
    const tagSlugsPath = path.join(ROOT, 'src', 'config', 'tag-slugs.json');
    const tagSlugs = existsSync(tagSlugsPath) ? JSON.parse(readFileSync(tagSlugsPath, 'utf8')) : {};
    const registryPath = path.join(ROOT, 'src', 'config', 'tag-registry.json');
    const tagRegistry = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, 'utf8')) : {};
    // 花园的公开键表（`.garden/link-map.json` 只含已发布笔记）；尚未同步花园时优雅降级为空
    const gardenLinkMapPath = path.join(ROOT, '.garden', 'link-map.json');
    const gardenLinkMap = existsSync(gardenLinkMapPath) ? JSON.parse(readFileSync(gardenLinkMapPath, 'utf8')) : null;

    const { snapshot, report } = buildBlogSnapshot({
        vaultDir,
        tagSlugs,
        tagRegistry,
        includeDrafts: args.includes('--include-drafts'),
        gardenLinkMap
    });

    // 构建期 fail-closed 隐私校验：文章引用的照片/卡片必须是公开数据；不通过时不写产物
    const integrity = validateBlogIntegrity(snapshot);
    report.integrity = integrity;
    if (!integrity.ok) {
        console.error(`[sync-blog] fail-closed 隐私校验失败（未写入 ${path.relative(ROOT, outFile)}）：\n${integrity.errors.map((e) => `  - ${e}`).join('\n')}`);
        process.exit(1);
    }

    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, JSON.stringify(snapshot), 'utf8');

    // 报告固定写到仓库内的 gitignored 报告目录（不往 Vault 里写任何东西）。
    // 可用 BLOG_REPORT_DIR 覆盖（默认 .blog-migration-out/reports）。
    const reportsDir = path.resolve(process.cwd(), process.env.BLOG_REPORT_DIR || path.join(ROOT, '.blog-migration-out', 'reports'));
    mkdirSync(reportsDir, { recursive: true });
    writeFileSync(
        path.join(reportsDir, 'blog-sync-report.json'),
        JSON.stringify({ generatedAt: new Date().toISOString(), vaultDir, outFile: path.relative(ROOT, outFile), ...report }, null, 2) + '\n',
        'utf8'
    );

    console.log(
        `[sync-blog] ${path.relative(ROOT, outFile)}：posts=${snapshot.posts.length} pages=${snapshot.pages.length} ` +
            `tags=${snapshot.tags.length}（公开 ${report.publicTags}）跳过草稿=${report.skippedDrafts.length} ` +
            `出链=${report.links.blog}（博客）/ ${report.links.garden}（花园）引用校验=通过`
    );
}

try {
    main();
} catch (error) {
    console.error(`[sync-blog] 失败：${error.message}`);
    process.exit(1);
}
