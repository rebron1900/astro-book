import { describe, it, expect } from 'vitest';
import { formatBuildMeta } from '../../src/lib/build-meta';

describe('build-meta formatBuildMeta', () => {
    // 2026-12-29T16:30:00Z = 北京时间 2026-12-30 00:30
    const utcCrossMidnight = Date.UTC(2026, 11, 29, 16, 30, 0);

    it('按北京时间格式化日期并拼接短哈希', () => {
        expect(formatBuildMeta(utcCrossMidnight, '811d798')).toEqual({
            date: '2026-12-30',
            shortSha: '811d798',
            label: '构建于 2026-12-30 · #811d798'
        });
    });

    it('无 git 短哈希时省略哈希段，仍保留构建日期', () => {
        const meta = formatBuildMeta(utcCrossMidnight, '   ');
        expect(meta.shortSha).toBe('');
        expect(meta.label).toBe('构建于 2026-12-30');
        expect(formatBuildMeta(utcCrossMidnight, null).label).toBe('构建于 2026-12-30');
        expect(formatBuildMeta(utcCrossMidnight, undefined).shortSha).toBe('');
    });
});
