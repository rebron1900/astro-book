/**
 * XMP 标签提取（纯函数，零运行时依赖，可在 Node 里单测）。
 *
 * 口径对齐 Afilmory：合并 Subject / Keywords / WeightedFlatSubject /
 * HierarchicalSubject；HierarchicalSubject 的 `父|子` 按 `|` 拆成独立标签。
 *
 * 真实 exifr 输出：标准 Lightroom/Adobe XMP 的键名是 `subject`、
 * `hierarchicalSubject`、`weightedFlatSubject`、`Keywords`（photoshop:Keywords），
 * 也可能带 `dc:` / `lr:` / `photoshop:` 命名空间。这里统一按小写 + 本地名比对，
 * 保证大小写与命名空间差异都不会漏标签。
 */

/** 所有需要识别的 XMP 字段写法（小写/驼峰/首字母大写/带命名空间）。 */
export const XMP_TAG_FIELDS = [
    'subject',
    'Subject',
    'dc:subject',
    'keywords',
    'Keywords',
    'photoshop:Keywords',
    'weightedFlatSubject',
    'WeightedFlatSubject',
    'lr:weightedFlatSubject',
    'hierarchicalSubject',
    'HierarchicalSubject',
    'lr:hierarchicalSubject'
] as const;

const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 32;

interface FieldGroup {
    aliases: string[];
    hierarchical: boolean;
}

/** 按展示优先级排列：Subject → Keywords → WeightedFlatSubject → HierarchicalSubject。 */
const FIELD_GROUPS: FieldGroup[] = [
    { aliases: ['subject', 'dc:subject'], hierarchical: false },
    { aliases: ['keywords', 'photoshop:keywords'], hierarchical: false },
    { aliases: ['weightedflatsubject', 'lr:weightedflatsubject'], hierarchical: false },
    { aliases: ['hierarchicalsubject', 'lr:hierarchicalsubject'], hierarchical: true }
];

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

/** 大小写/命名空间不敏感地收集一个字段的所有值。 */
function valuesOf(raw: Record<string, unknown>, group: FieldGroup): string[] {
    const aliases = new Set(group.aliases.map((alias) => alias.toLowerCase()));
    const values: string[] = [];
    for (const [key, value] of Object.entries(raw)) {
        const lower = key.toLowerCase();
        const local = lower.includes(':') ? lower.slice(lower.lastIndexOf(':') + 1) : lower;
        if (!aliases.has(lower) && !aliases.has(local)) continue;
        values.push(...asStringList(value));
    }
    return values;
}

/** 从 exifr 解析结果里提取 XMP 标签；缺失字段一律安全跳过。 */
export function extractXmpTags(raw: Record<string, unknown> | null | undefined): string[] {
    if (!raw || typeof raw !== 'object') return [];
    const groups: string[][] = [];
    for (const group of FIELD_GROUPS) {
        const values = valuesOf(raw, group);
        if (group.hierarchical) groups.push(values.flatMap((value) => splitHierarchicalTag(value)));
        else groups.push(values);
    }
    return mergeTags(...groups);
}
