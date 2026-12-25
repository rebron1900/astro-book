/**
 * 博客文章的反向链接索引（跨区：博客 → 博客，花园 → 博客）。
 *
 * - 博客内部出链来自 `src/data/blog-obsidian.json` 的 `outbound.blog`
 * - 花园到博客的出链来自 `.garden/link-map.json` 的 `blogLinks`（只含已发布博客的 slug）
 *
 * 数据只在构建期读取，不把 vault 路径或未发布标题带进产物。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { BacklinkEntry, BlogLinkSnapshot, GardenLinkMap } from '../garden/backlinks';
import { gardenHrefOf } from '../garden/path';

const LINK_MAP = path.join(process.cwd(), '.garden', 'link-map.json');
const BLOG_SNAPSHOT = path.join(process.cwd(), 'src', 'data', 'blog-obsidian.json');

function readJsonFile<T>(file: string): T | null {
    if (!existsSync(file)) return null;
    try {
        return JSON.parse(readFileSync(file, 'utf8')) as T;
    } catch {
        return null;
    }
}

function addEntry(index: Map<string, BacklinkEntry[]>, target: string, entry: BacklinkEntry): void {
    const list = index.get(target) ?? [];
    if (!list.some((item) => item.kind === entry.kind && item.id === entry.id)) list.push(entry);
    index.set(target, list);
}

/** 纯构建函数（便于单测）：合并博客内部与花园来源的反链。 */
export function buildBlogBacklinkIndex(
    blogSnapshot: BlogLinkSnapshot | null | undefined,
    gardenLinkMap: GardenLinkMap | null | undefined
): Map<string, BacklinkEntry[]> {
    const index = new Map<string, BacklinkEntry[]>();

    for (const post of [...(blogSnapshot?.posts ?? []), ...(blogSnapshot?.pages ?? [])]) {
        const slug = String(post.slug ?? '').trim();
        if (!slug) continue;
        const title = String(post.title ?? '').trim() || slug;
        const entry: BacklinkEntry = { id: slug, title, href: `/${slug}/`, kind: 'blog' };
        for (const target of post.outbound?.blog ?? []) {
            if (!target || target === slug) continue;
            addEntry(index, target, entry);
        }
    }

    for (const note of gardenLinkMap?.notes ?? []) {
        const id = String(note.id ?? '').trim();
        if (!id) continue;
        const title = String(note.title ?? '').trim() || id;
        const entry: BacklinkEntry = { id, title, href: gardenHrefOf(id), kind: 'garden' };
        for (const target of note.blogLinks ?? []) {
            if (!target) continue;
            addEntry(index, target, entry);
        }
    }

    for (const list of index.values()) {
        list.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
    }
    return index;
}

let cached: Map<string, BacklinkEntry[]> | null = null;

export function getBlogBacklinkIndex(): Map<string, BacklinkEntry[]> {
    if (cached) return cached;
    cached = buildBlogBacklinkIndex(readJsonFile<BlogLinkSnapshot>(BLOG_SNAPSHOT), readJsonFile<GardenLinkMap>(LINK_MAP));
    return cached;
}

/** 某篇博客的反链；没有就是空数组（页面整块不渲染） */
export function blogBacklinksOf(slug: string): BacklinkEntry[] {
    return getBlogBacklinkIndex().get(slug) ?? [];
}
