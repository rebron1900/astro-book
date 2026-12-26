import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('月度运动卡明细浮层（对齐听歌卡 tippy hover）', () => {
    const astro = readFileSync('src/components/islands/LedgerExerciseMonth.astro', 'utf8');
    const client = readFileSync('src/lib/client/exercise-month-card.ts', 'utf8');
    const scss = readFileSync('src/styles/blocks/_exercise-month-card.scss', 'utf8');

    it('模板改为 <template> 且不再有页面内联展开面板', () => {
        expect(astro).toContain('<template data-em-detail-template>');
        expect(astro).toContain('data-em-rest');
        expect(astro).not.toContain('data-em-detail hidden');
        expect(astro).not.toContain('aria-expanded');
    });

    it('直接调用 tippy，不占用全局 80 条回收池', () => {
        expect(client).toMatch(/import tippy from 'tippy\.js'/);
        expect(client).not.toMatch(/import[^;]*createTippy/);
        expect(client).not.toContain('createTippy(');
        expect(client).toContain('theme: \'auto\'');
        expect(client).toContain('placement: \'top-start\'');
        expect(client).toContain("maxWidth: 'min(21rem, 92vw)'");
        expect(client).toContain('interactive: true');
        expect(client).toContain('trigger: \'mouseenter focus click\'');
        expect(client).toContain('delay: [DEFAULT_DELAY[0], 60]');
        expect(client).toContain('MutationObserver');
        expect(client).toContain('emBound');
    });

    it('浮层面板样式适配 body 下的 tippy，并保留可滚动限高', () => {
        expect(scss).toContain('.em-detail-panel');
        expect(scss).toMatch(/\.em-detail-list\s*\{[^}]*max-block-size:\s*min\(17rem,\s*55vh\)/);
    });
});
