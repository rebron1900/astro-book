/**
 * 花园笔记的元数据（标题 / 标签 / 日期）。
 *
 * 为什么不用 Astro collection 的 `data`：`sync-garden.mjs` 写 `.garden/content/` 时只写
 * 剥离后的正文，frontmatter 不进镜像，所以 collection 拿不到 title/tags。而 link-map 是
 * sync 的权威产物，标题规则（frontmatter → 文件名）它已经算好了，页面统一从这里取。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isObsidianBlogSource } from '../blog/source';

export interface GardenMeta {
    id: string;
    title: string;
    tags: string[];
    date?: string;
    relPath?: string;
}

interface LinkMapNote {
    id: string;
    title?: string;
    tags?: string[];
    date?: string | null;
    relPath?: string;
    links?: string[];
    blogLinks?: string[];
}

const LINK_MAP = path.join(process.cwd(), '.garden', 'link-map.json');
const BLOG_SNAPSHOT = path.join(process.cwd(), 'src', 'data', 'blog-obsidian.json');
let cached: Map<string, GardenMeta> | null = null;
let cachedDigest: string | null = null;

export function getGardenMetaIndex(): Map<string, GardenMeta> {
    if (cached) return cached;

    const index = new Map<string, GardenMeta>();
    if (existsSync(LINK_MAP)) {
        const raw = JSON.parse(readFileSync(LINK_MAP, 'utf8')) as { notes?: LinkMapNote[] };
        for (const note of raw.notes ?? []) {
            const fallback = note.id.split('/').pop() ?? note.id;
            index.set(note.id, {
                id: note.id,
                title: String(note.title ?? '').trim() || fallback,
                tags: note.tags ?? [],
                date: note.date ?? undefined,
                relPath: note.relPath
            });
        }
    }

    cached = index;
    return cached;
}

export function gardenMetaOf(id: string): GardenMeta | undefined {
    return getGardenMetaIndex().get(id);
}

/**
 * link-map 的内容指纹（id / 标题 / 标签 / 日期 / 出链 / 博客链接，以及博客→花园入链）。
 *
 * 花园页的可见内容不止正文：标题、标签来自 link-map，反向链接与关系图面板
 * 也由全站 link-map 决定（图面板的截断还依赖全局度数）。这些都不进 Astro 的
 * 模块依赖图（读文件在模块顶层，且被 Map 缓存），所以必须显式放进 cacheKey，
 * 否则只改 frontmatter/链接时会命中跳过、留下旧页面。
 *
 * 做不到更细的按笔记指纹：一处链接变化就可能影响任意笔记的反链与图谱，
 * 因此统一用全表指纹；这不会影响「memos 等单一数据源更新不重建花园页」的目标。
 */
export function getGardenLinkMapDigest(): string {
    if (cachedDigest !== null) return cachedDigest;
    try {
        const raw = JSON.parse(readFileSync(LINK_MAP, 'utf8')) as { notes?: LinkMapNote[] };
        const notes = (raw.notes ?? [])
            .map((note) => ({
                id: note.id,
                title: note.title ?? '',
                tags: note.tags ?? [],
                date: note.date ?? null,
                links: note.links ?? [],
                blogLinks: note.blogLinks ?? []
            }))
            .sort((a, b) => a.id.localeCompare(b.id));
        // 博客→花园的入链也决定花园页的反链区块，必须一起纳入指纹；
        // 仅在 BLOG_SOURCE=obsidian 时读快照，避免本地残留旧 blog-obsidian.json 切回 ghost 时出现幽灵反链。
        let blogGardenLinks: Array<{ slug: string; title: string; garden: string[] }> = [];
        if (isObsidianBlogSource()) {
            try {
                const snapshot = JSON.parse(readFileSync(BLOG_SNAPSHOT, 'utf8')) as {
                    posts?: Array<{ slug?: string; title?: string; outbound?: { garden?: string[] } }>;
                    pages?: Array<{ slug?: string; title?: string; outbound?: { garden?: string[] } }>;
                };
                blogGardenLinks = [...(snapshot.posts ?? []), ...(snapshot.pages ?? [])]
                    .map((entry) => ({
                        slug: String(entry.slug ?? ''),
                        title: String(entry.title ?? ''),
                        garden: entry.outbound?.garden ?? []
                    }))
                    .sort((a, b) => a.slug.localeCompare(b.slug));
            } catch {
                blogGardenLinks = [];
            }
        }
        cachedDigest = createHash('sha1').update(JSON.stringify({ notes, blog: blogGardenLinks })).digest('hex').slice(0, 20);
    } catch {
        // 没有 link-map（本地未同步花园）时退化为固定值，不影响无花园数据的构建
        cachedDigest = 'no-link-map';
    }
    return cachedDigest;
}
