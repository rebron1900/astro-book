/**
 * 博客内容数据（文章 / 页面 / 标签）的双源入口：`BLOG_SOURCE=ghost | obsidian`。
 *
 * - settings / authors 已拆到 `src/config/site.ts` 与 `src/config/authors.ts`：
 *   全站 20+ 组件不再从 Ghost 数据里读站点配置，换内容源时标题/导航/脚本不变。
 * - `BLOG_SOURCE=ghost`（默认）：沿用 `src/data/ghost.json`
 * - `BLOG_SOURCE=obsidian`：读取 `scripts/sync-blog.mjs` 生成的 `src/data/blog-obsidian.json`
 *   （由 Obsidian Vault 的 `55-Blog/YYYY/*.md` 与 `55-Blog/_pages/*.md` 解析而来）
 *
 * 页面仍只 import 自己真正用到的细粒度模块，Astro 增量构建才能按依赖图判断重渲染范围。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Post, Page, Tag } from '@ts-ghost/content-api';

import ghostJson from '../../data/ghost.json';
import { settings as siteSettings } from '../../config/site';
import { authors as siteAuthors } from '../../config/authors';
import { resolveBlogSource } from '../../lib/blog/source';

export type { SiteSettings } from '../../config/site';
export type { AuthorProfile } from '../../config/authors';

export interface GhostAuthor {
    id: string;
    name: string;
    profile_image?: string;
    cover_image?: string;
    bio?: string;
    slug?: string;
    [key: string]: unknown;
}

export interface GhostData {
    settings: unknown;
    posts: (Post & { type: string })[];
    pages: (Page & { type: string })[];
    authors: GhostAuthor[];
    tags: (Tag & { posts: Post[] })[];
}

export interface BlogSnapshot {
    source: 'ghost' | 'obsidian';
    posts: (Post & { type: string })[];
    pages: (Page & { type: string })[];
    tags: (Tag & { posts: Post[] })[];
}

export const blogSource = resolveBlogSource();

function loadObsidianSnapshot(): BlogSnapshot {
    const candidates = [
        path.join(process.cwd(), 'src', 'data', 'blog-obsidian.json'),
        path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'data', 'blog-obsidian.json')
    ];
    const file = candidates.find((candidate) => existsSync(candidate));
    if (!file) {
        throw new Error('BLOG_SOURCE=obsidian 但找不到 src/data/blog-obsidian.json，请先运行 `node scripts/sync-blog.mjs`');
    }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<BlogSnapshot>;
    if (!Array.isArray(parsed.posts) || !Array.isArray(parsed.pages) || !Array.isArray(parsed.tags)) {
        throw new Error('blog-obsidian.json 结构不完整（posts/pages/tags 必须为数组）');
    }
    return {
        source: 'obsidian',
        posts: parsed.posts as (Post & { type: string })[],
        pages: parsed.pages as (Page & { type: string })[],
        tags: parsed.tags as (Tag & { posts: Post[] })[]
    };
}

const snapshot: BlogSnapshot =
    blogSource === 'obsidian'
        ? loadObsidianSnapshot()
        : {
              source: 'ghost',
              posts: (ghostJson as unknown as GhostData).posts,
              pages: (ghostJson as unknown as GhostData).pages,
              tags: (ghostJson as unknown as GhostData).tags
          };

export const settings = siteSettings;
export const authors = siteAuthors;
export const postsAll = snapshot.posts;
export const pages = snapshot.pages;
export const tags = snapshot.tags;
