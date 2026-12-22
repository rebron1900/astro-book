/**
 * 博客内容源开关：`BLOG_SOURCE=ghost`（默认）| `obsidian`。
 *
 * - ghost：读取 src/data/ghost.json（现有线上形态）
 * - obsidian：读取 scripts/sync-blog.mjs 从 Obsidian Vault 解析出的 src/data/blog-obsidian.json
 */
export type BlogSource = 'ghost' | 'obsidian';

export function resolveBlogSource(env: Record<string, string | undefined> = process.env): BlogSource {
    const raw = String(env.BLOG_SOURCE ?? '').trim().toLowerCase();
    if (!raw || raw === 'ghost') return 'ghost';
    if (raw === 'obsidian') return 'obsidian';
    throw new Error(`未知的 BLOG_SOURCE="${raw}"，只支持 ghost 或 obsidian`);
}
