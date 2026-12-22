/**
 * 构建期卡片索引读取（cache/cards-index.json）。
 *
 * 只给 [slug].astro 的卡短代码渲染与增量缓存键使用：按需取单张卡，
 * 避免页面直接 import 全量 timeline-store 导致任一数据源变化都全站重渲染。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { findBlockTags } from './block-tags';

export interface CardEntry {
    rid: string;
    data: any;
}

export interface CardsIndex {
    version: number;
    count: number;
    counts: Record<string, number>;
    cards: Record<string, Record<string, CardEntry>>;
}

let cached: CardsIndex | null = null;

export function cardsIndexFile(): string {
    return path.join(process.cwd(), 'cache', 'cards-index.json');
}

export function loadCardsIndex(): CardsIndex {
    if (cached) return cached;
    const file = cardsIndexFile();
    if (!existsSync(file)) {
        throw new Error('缺少 cache/cards-index.json，请先运行 `node scripts/build-cards-index.mjs`');
    }
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as CardsIndex;
    if (!parsed || typeof parsed !== 'object' || !parsed.cards) throw new Error('cache/cards-index.json 结构无效');
    cached = parsed;
    return parsed;
}

/** 重置内存缓存（测试用）。 */
export function resetCardsIndexCache(): void {
    cached = null;
}

/** 取一张公开卡片；不存在返回 null（由调用方 fail-closed）。 */
export function getCard(kind: string, id: string): CardEntry | null {
    const index = loadCardsIndex();
    return index.cards?.[kind]?.[id] ?? null;
}

/** 从渲染后的正文 HTML 中提取引用的卡片短代码。 */
export function extractCardRefs(html: string): Array<{ kind: string; id: string }> {
    const refs: Array<{ kind: string; id: string }> = [];
    for (const { attrs } of findBlockTags(html, 'blog-card')) {
        if (!attrs.kind || !attrs.id) continue;
        refs.push({ kind: attrs.kind, id: attrs.id });
    }
    return refs;
}
