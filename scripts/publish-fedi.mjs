#!/usr/bin/env node
/**
 * 部署完成后的联邦宇宙发嘟桥。
 *
 * 只处理「上线之后新发布」的文章：published_at 早于 cutoff 的旧文一律跳过，
 * 这样新 worker 上线时不必追发历史文章，也不会因为旧文没有映射而报错。
 *
 * 零新增依赖；所有网络/文件入口都可注入，便于单测。
 *
 * 用法：node scripts/publish-fedi.mjs [--dry-run] [--source ghost|obsidian]
 * 环境变量：
 *   BLOG_SOURCE            可选；ghost（默认）或 obsidian，决定读 ghost.json 还是 blog-obsidian.json
 *   FEDI_PUBLISH_SECRET    必填（非 dry-run）；less 端的 X-Trigger-Secret
 *   FEDI_CUTOFF_ISO        可选；默认 2026-12-11T02:30:00.000Z
 *   FEDI_DRY_RUN           可选；=1 等同 --dry-run
 *   FEDI_PUBLISH_ENDPOINT  可选；默认 https://less.190102.xyz:4433/api/fedi/publish
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

export const DEFAULT_CUTOFF_ISO = '2026-12-11T02:30:00.000Z';
export const DEFAULT_PUBLISH_ENDPOINT = 'https://less.190102.xyz:4433/api/fedi/publish';
export const DEFAULT_SITE_URL = 'https://1900.live';
export const DEFAULT_TIMEOUT_MS = 15000;

const DEFAULT_GHOST_PATH = fileURLToPath(new URL('../src/data/ghost.json', import.meta.url));
const DEFAULT_OBSIDIAN_PATH = fileURLToPath(new URL('../src/data/blog-obsidian.json', import.meta.url));

/** 归一化内容源：只认 obsidian，其余一律按 ghost（与 sync-blog / build 脚本一致）。 */
export function resolveBlogSource(raw) {
    return String(raw ?? '').trim().toLowerCase() === 'obsidian' ? 'obsidian' : 'ghost';
}

function cutoffTime(cutoffIso) {
    const value = Date.parse(String(cutoffIso ?? ''));
    if (Number.isNaN(value)) {
        throw new Error(`FEDI_CUTOFF_ISO 不是合法时间：${cutoffIso}`);
    }
    return value;
}

function isArticle(post) {
    return !!post && typeof post === 'object' && typeof post.slug === 'string' && post.slug.trim().length > 0 && (post.type === undefined || post.type === 'post');
}

/**
 * 仅筛出 published_at 合法且 >= cutoff 的文章，按发布时间升序。
 * @param {Array<Record<string, unknown>>} posts
 * @param {string} cutoffIso
 */
export function selectPostsToPublish(posts, cutoffIso = DEFAULT_CUTOFF_ISO) {
    const cutoff = cutoffTime(cutoffIso);
    return (Array.isArray(posts) ? posts : [])
        .filter((post) => {
            if (!isArticle(post)) return false;
            if (typeof post.published_at !== 'string') return false;
            const published = Date.parse(post.published_at);
            return !Number.isNaN(published) && published >= cutoff;
        })
        .sort((a, b) => Date.parse(a.published_at) - Date.parse(b.published_at));
}

/** 组装单篇发嘟请求体（冻结字段名，便于后端直接消费）。 */
function degradeSummaryText(value) {
    return String(value ?? '')
        .replace(/```(gallery|photos|card|bookmark|embed|video)[^\n]*\n[\s\S]*?```/g, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function buildPublishPayload(post, siteUrl = DEFAULT_SITE_URL) {
    const base = String(siteUrl || DEFAULT_SITE_URL).replace(/\/+$/, '');
    const tags = Array.isArray(post.tags)
        ? post.tags.map((tag) => (typeof tag === 'string' ? tag : tag && typeof tag.name === 'string' ? tag.name : '')).filter(Boolean)
        : [];
    return {
        slug: post.slug,
        title: post.title ?? '',
        url: `${base}/${post.slug}`,
        excerpt: degradeSummaryText(post.excerpt ?? ''),
        tags,
        published_at: post.published_at ?? null
    };
}

export function buildPublishUrl(endpoint, dryRun) {
    const base = String(endpoint || DEFAULT_PUBLISH_ENDPOINT);
    if (!dryRun) return base;
    return `${base}${base.includes('?') ? '&' : '?'}dry_run=1`;
}

/** 读取 ghost.json 的 posts（只取文章，pages 不在其中）。 */
export async function loadGhostPosts(ghostPath = DEFAULT_GHOST_PATH) {
    const raw = await readFile(ghostPath, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data?.posts) ? data.posts : [];
}

/** 按内容源读取 posts 快照：ghost.json 或 sync-blog 产出的 blog-obsidian.json（同构）。 */
export async function loadBlogPosts(options = {}) {
    const source = resolveBlogSource(options.source ?? process.env.BLOG_SOURCE);
    const file = source === 'obsidian'
        ? options.obsidianPath ?? DEFAULT_OBSIDIAN_PATH
        : options.ghostPath ?? DEFAULT_GHOST_PATH;
    return { source, file, posts: await loadGhostPosts(file) };
}

/**
 * 主流程。返回结果而不是直接 exit，方便单测与 CI 判断。
 * @param {object} options
 */
export async function runPublishFedi(options = {}) {
    const endpoint = options.endpoint ?? process.env.FEDI_PUBLISH_ENDPOINT ?? DEFAULT_PUBLISH_ENDPOINT;
    const secret = options.secret ?? process.env.FEDI_PUBLISH_SECRET ?? '';
    const cutoffIso = options.cutoffIso ?? process.env.FEDI_CUTOFF_ISO ?? DEFAULT_CUTOFF_ISO;
    const dryRun = options.dryRun ?? process.env.FEDI_DRY_RUN === '1';
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const logger = options.logger ?? console;
    const siteUrl = options.siteUrl ?? DEFAULT_SITE_URL;

    const source = resolveBlogSource(options.source ?? process.env.BLOG_SOURCE);
    const posts = options.posts ?? (await loadBlogPosts({ source, ghostPath: options.ghostPath, obsidianPath: options.obsidianPath })).posts;
    const selected = selectPostsToPublish(posts, cutoffIso);
    const skippedByCutoff = Math.max(0, posts.length - selected.length);

    logger.log(`[fedi] source=${source} cutoff=${cutoffIso}`);
    logger.log(`[fedi] ${source} 共 ${posts.length} 篇文章，cutoff 之前跳过 ${skippedByCutoff} 篇，命中 ${selected.length} 篇${dryRun ? '（dry-run）' : ''}`);

    if (!selected.length) {
        logger.log('[fedi] 没有上线后的新文章，无需发嘟。');
        return { skipped: false, dryRun, total: 0, sent: 0, failed: 0, results: [] };
    }

    if (!secret && !dryRun) {
        logger.warn('[fedi] 未配置 FEDI_PUBLISH_SECRET，跳过发嘟（不影响站点部署）。');
        return { skipped: true, reason: 'missing-secret', dryRun, total: selected.length, sent: 0, failed: 0, results: [] };
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
        throw new Error('当前 Node 没有可用的 fetch');
    }

    const url = buildPublishUrl(endpoint, dryRun);
    const results = [];

    for (const post of selected) {
        const payload = buildPublishPayload(post, siteUrl);
        const body = dryRun ? { ...payload, dry_run: true } : payload;
        const headers = { 'Content-Type': 'application/json' };
        if (secret) headers['X-Trigger-Secret'] = secret;

        try {
            const response = await fetchImpl(url, {
                method: 'POST',
                headers,
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(timeoutMs)
            });
            const text = typeof response.text === 'function' ? await response.text().catch(() => '') : '';

            if (!response.ok) {
                logger.error(`[fedi] ${payload.slug} 发嘟失败：HTTP ${response.status ?? 'error'} ${String(text).slice(0, 200)}`);
                results.push({ slug: payload.slug, ok: false, status: response.status ?? null });
                continue;
            }
            logger.log(`[fedi] ${payload.slug} ${dryRun ? 'dry-run 校验通过' : '已提交发嘟'}`);
            results.push({ slug: payload.slug, ok: true, status: response.status ?? null });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error(`[fedi] ${payload.slug} 请求异常：${message}`);
            results.push({ slug: payload.slug, ok: false, error: message });
        }
    }

    const sent = results.filter((item) => item.ok).length;
    const failed = results.length - sent;
    logger.log(`[fedi] 完成：成功 ${sent} 篇，失败 ${failed} 篇${dryRun ? '（dry-run 未真实发嘟）' : ''}`);
    return { skipped: false, source, dryRun, total: selected.length, sent, failed, results };
}

function isDirectRun() {
    const entry = process.argv[1];
    if (!entry) return false;
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

function parseSourceArg(argv) {
    const inline = argv.find((arg) => arg.startsWith('--source='));
    if (inline) return inline.slice('--source='.length);
    const index = argv.indexOf('--source');
    if (index >= 0) return argv[index + 1];
    return undefined;
}

if (isDirectRun()) {
    const dryRun = process.argv.includes('--dry-run') || process.env.FEDI_DRY_RUN === '1';
    const source = parseSourceArg(process.argv);
    try {
        const result = await runPublishFedi({ dryRun, ...(source ? { source } : {}) });
        if (result.failed > 0) process.exitCode = 1;
    } catch (error) {
        // 不打印 secret；只给出可定位的错误摘要
        console.error('[fedi] 发嘟脚本失败：', error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
}
