import { describe, expect, it } from 'vitest';
import { extractXmpTags, mergeTags, splitHierarchicalTag } from '../../src/lib/photos/xmp';

describe('XMP 标签提取', () => {
    it('合并 Subject / Keywords / WeightedFlatSubject / HierarchicalSubject 并去重', () => {
        const tags = extractXmpTags({
            Subject: ['海边', '日落'],
            Keywords: ['海边', ' 旅行 '],
            WeightedFlatSubject: ['摄影'],
            HierarchicalSubject: ['旅行|海边']
        });
        expect(tags).toEqual(['海边', '日落', '旅行', '摄影']);
    });

    it('层级标签按 | 拆词并逐段清洗', () => {
        expect(splitHierarchicalTag(' 地点| 海边 |')).toEqual(['地点', '海边']);
        expect(splitHierarchicalTag('单标签')).toEqual(['单标签']);
    });

    it('单标签截断到 32 字符、最多保留 10 个', () => {
        const tags = mergeTags([`${'长'.repeat(40)}`, ...Array.from({ length: 12 }, (_, i) => `t${i}`)]);
        expect(tags[0]).toHaveLength(32);
        expect(tags).toHaveLength(10);
    });

    it('缺失或非法字段安全返回空数组', () => {
        expect(extractXmpTags(null)).toEqual([]);
        expect(extractXmpTags({ Subject: 42 as unknown as string })).toEqual([]);
        expect(extractXmpTags({ Keywords: ['', '   '] })).toEqual([]);
    });
});
