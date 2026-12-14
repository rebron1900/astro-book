/**
 * XMP 标签提取（纯函数，零运行时依赖，可在 Node 里单测）。
 *
 * 口径对齐 Afilmory：合并 Subject / Keywords / WeightedFlatSubject /
 * HierarchicalSubject；HierarchicalSubject 的 `父|子` 按 `|` 拆成独立标签。
 * 与后端 `sanitizeTags` 保持同一上限：trim、去空、去重、单标签 32 字符、最多 10 个。
 */

export const XMP_TAG_FIELDS = ['Subject', 'Keywords', 'WeightedFlatSubject', 'HierarchicalSubject'] as const;

const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 32;

function asStringList(value: unknown): string[] {
    if (typeof value === 'string') return value.trim() ? [value] : [];
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
    return [];
}

/** 单段标签清洗；超过 32 字符截断。 */
export function normalizeTag(value: string): string {
    const tag = String(value || '')
        .trim()
        .replace(/\s+/g, ' ');
    return tag.length > MAX_TAG_LENGTH ? tag.slice(0, MAX_TAG_LENGTH).trim() : tag;
}

/** 层级标签 `父|子` 拆词；普通标签原样返回。 */
export function splitHierarchicalTag(value: string): string[] {
    return String(value || '')
        .split('|')
        .map((part) => normalizeTag(part))
        .filter(Boolean);
}

/** 合并多组标签并去重，最多 10 个。 */
export function mergeTags(...groups: string[][]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
        for (const raw of group) {
            const tag = normalizeTag(raw);
            if (!tag) continue;
            const key = tag.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(tag);
            if (out.length >= MAX_TAGS) return out;
        }
    }
    return out;
}

/** 从 exifr 解析结果里提取 XMP 标签；缺失字段一律安全跳过。 */
export function extractXmpTags(raw: Record<string, unknown> | null | undefined): string[] {
    if (!raw || typeof raw !== 'object') return [];
    const flat: string[] = [];
    const hierarchical: string[] = [];
    for (const field of XMP_TAG_FIELDS) {
        for (const value of asStringList(raw[field])) {
            if (field === 'HierarchicalSubject') hierarchical.push(...splitHierarchicalTag(value));
            else flat.push(value);
        }
    }
    return mergeTags(flat, hierarchical);
}
