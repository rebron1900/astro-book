/**
 * Ghost 侧数据（settings / 文章 / 页面 / 作者 / 标签）。
 *
 * 从 `src/api/store.ts` 拆出来的细粒度入口：页面只 import 自己真正用到的
 * store 模块，Astro 的增量构建才能按依赖图判断「这次要重渲染哪些页面」。
 * 例如 `[slug].astro` 只依赖本模块，`memos.json` 更新时它就不会重渲染。
 */
import type { Post, Page, Tag } from '@ts-ghost/content-api';
import type { Settings } from '../ghost';

import ghostJson from '../../data/ghost.json';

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
    settings: Settings | null;
    posts: (Post & { type: string })[];
    pages: (Page & { type: string })[];
    authors: GhostAuthor[];
    tags: (Tag & { posts: Post[] })[];
}

const ghost = ghostJson as unknown as GhostData;

export const settings = ghost.settings;
export const postsAll = ghost.posts;
export const pages = ghost.pages;
export const authors = { authors: ghost.authors };
export const tags = ghost.tags;
