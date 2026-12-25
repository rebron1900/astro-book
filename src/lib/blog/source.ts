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

/** 不抛错的守卫：仅当显式选择 obsidian 源时才把 blog-obsidian.json 纳入跨区反链/缓存指纹。 */
export function isObsidianBlogSource(env: Record<string, string | undefined> = process.env): boolean {
    return String(env.BLOG_SOURCE ?? '').trim().toLowerCase() === 'obsidian';
}
