/**
 * 花园的反向链接索引（跨区：花园 → 花园，博客 → 花园）。
 *
 * - 花园出链来自 gitignored 的 `.garden/link-map.json`（`links`）
 * - 博客到花园的出链来自 `src/data/blog-obsidian.json` 的 `outbound.garden`
 *   （只在 BLOG_SOURCE=obsidian 时存在；缺失时只算花园内部反链）
 *
 * 只读公开产物的公开字段，不把 vault 路径或正文带进任何公开产物。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gardenHrefOf } from './path';
import { isObsidianBlogSource, type BlogSource } from '../blog/source';

export interface BacklinkEntry {
    id: string;
    title: string;
    href: string;
    kind: 'garden' | 'blog';
}

export interface GardenLinkMapNote {
    id: string;
    title?: string;
    links?: string[];
    blogLinks?: string[];
}

export interface GardenLinkMap {
    notes?: GardenLinkMapNote[];
    keys?: Record<string, string>;
}

export interface BlogSnapshotEntry {
    slug: string;
    title?: string;
    outbound?: { garden?: string[]; blog?: string[] };
}

export interface BlogLinkSnapshot {
    posts?: BlogSnapshotEntry[];
    pages?: BlogSnapshotEntry[];
}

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

/** 纯构建函数（便于单测）：合并花园内部与博客来源的反链。 */
export function buildGardenBacklinkIndex(
    linkMap: GardenLinkMap | null | undefined,
    blogSnapshot: BlogLinkSnapshot | null | undefined,
    blogSource: BlogSource = isObsidianBlogSource() ? 'obsidian' : 'ghost'
): Map<string, BacklinkEntry[]> {
    const index = new Map<string, BacklinkEntry[]>();

    const gardenNotes = linkMap?.notes ?? [];
    const gardenTitles = new Map<string, string>();
    for (const note of gardenNotes) gardenTitles.set(note.id, String(note.title ?? '').trim() || note.id);

    for (const note of gardenNotes) {
        const title = gardenTitles.get(note.id) ?? note.id;
        const entry: BacklinkEntry = { id: note.id, title, href: gardenHrefOf(note.id), kind: 'garden' };
        for (const target of note.links ?? []) {
            if (!target || target === note.id) continue;
            addEntry(index, target, entry);
        }
    }

    if (blogSource === 'obsidian') {
        for (const post of [...(blogSnapshot?.posts ?? []), ...(blogSnapshot?.pages ?? [])]) {
            const slug = String(post.slug ?? '').trim();
            if (!slug) continue;
            const title = String(post.title ?? '').trim() || slug;
            const entry: BacklinkEntry = { id: slug, title, href: `/${slug}/`, kind: 'blog' };
            for (const target of post.outbound?.garden ?? []) {
                if (!target) continue;
                addEntry(index, target, entry);
            }
        }
    }

    for (const list of index.values()) {
        list.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
    }
    return index;
}

let cached: Map<string, BacklinkEntry[]> | null = null;

/** 构建期只读一次并反转成 inbound 表；产物缺失时退化为空表。 */
export function getBacklinkIndex(): Map<string, BacklinkEntry[]> {
    if (cached) return cached;
    cached = buildGardenBacklinkIndex(readJsonFile<GardenLinkMap>(LINK_MAP), readJsonFile<BlogLinkSnapshot>(BLOG_SNAPSHOT));
    return cached;
}

/** 某一篇的反链；没有就是空数组（页面负责空态/隐藏） */
export function backlinksOf(id: string): BacklinkEntry[] {
    return getBacklinkIndex().get(id) ?? [];
}
