import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('影视时间线外链海报首字兜底（P1-2 回归）', () => {
    for (const file of ['LedgerEmby.astro', 'LedgerEmbyGroup.astro']) {
        it(`${file} 首字占位常驻底层，外链封面 404 时移除 img 露出首字且同格叠放`, () => {
            const src = readFileSync(`src/components/islands/${file}`, 'utf8');
            // 首字 <span> 不再放在 coverUrl 三元表达式的互斥分支里，而是常驻 .cover 底层
            expect(src).not.toMatch(/coverUrl\s*\?\s*<img/);
            expect(src).toContain('<span aria-hidden="true" style="grid-area: 1 / 1">');
            // .neodb-card .cover 是 display:grid，img 与 span 必须显式落在同一格避免撑成两行
            expect(src).toMatch(/<img[^>]*style="grid-area: 1 \/ 1"[^>]*onerror="this\.remove\(\)"/);
        });
    }

    it('影视外链封面叠放不依赖仅时间线加载的 timeline.scss 选择器', () => {
        const scss = readFileSync('src/styles/pages/timeline/_intro-ledger.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/timeline/_memo-cards.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/timeline/_media-cards.scss', 'utf8') +
        '\n' + readFileSync('src/styles/pages/timeline/_timeline-tail.scss', 'utf8');
        expect(scss).toContain('.neodb-card .cover');
        expect(scss).toContain('display: grid;');
    });
});
