import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('时间线卡片 3D 上下翻转（rotateX + 方案②动态伸缩高）', () => {
    const exercise = readFileSync('src/components/islands/LedgerExerciseMonth.astro', 'utf8');
    const emby = readFileSync('src/components/islands/LedgerEmbyGroup.astro', 'utf8');
    const health = readFileSync('src/components/islands/HealthCard.astro', 'utf8');
    const client = readFileSync('src/lib/client/card-flip.ts', 'utf8');
    const scss = readFileSync('src/styles/blocks/_flip-card.scss', 'utf8');
    const timelineScss = readFileSync('src/styles/pages/timeline.scss', 'utf8');

    it('三张推荐卡都改用 flip-card 正反面结构，不再保留旧 tippy/内联面板', () => {
        for (const source of [exercise, emby, health]) {
            expect(source).toContain('data-flip-card');
            expect(source).toContain('data-flip-inner');
            expect(source).toContain('flip-front');
            expect(source).toContain('flip-back');
            expect(source).toContain('data-flip-scroll');
            expect(source).toContain('data-flip-back');
        }
        expect(exercise).not.toContain('data-em-detail-template');
        expect(exercise).not.toContain('data-em-rest');
        expect(emby).not.toContain('emby-episode-template');
        expect(emby).not.toContain('data-emby-episode');
        expect(health).not.toContain('data-health-tip');
        expect(exercise).not.toContain('tippy');
        expect(emby).not.toContain('tippy');
        expect(health).not.toContain('tippy');
    });

    it('旧的三套 tippy 客户端脚本已清理，改由 card-flip.ts 统一挂载', () => {
        expect(existsSync('src/lib/client/exercise-month-card.ts')).toBe(false);
        expect(existsSync('src/lib/client/emby-group.ts')).toBe(false);
        expect(existsSync('src/lib/client/health-tips.ts')).toBe(false);
        expect(existsSync('src/lib/client/card-flip.ts')).toBe(true);
        const list = readFileSync('src/components/islands/List.astro', 'utf8');
        expect(list).toContain('initCardFlips');
        expect(list).not.toContain('initExerciseMonthCards');
        expect(list).not.toContain('initEmbyGroups');
        expect(list).not.toContain('initHealthTips');
    });

    it('翻转样式：rotateX(180deg)、preserve-3d、backface-visibility 与减弱动态降级', () => {
        expect(scss).toContain('perspective: 1100px');
        expect(scss).toContain('transform-style: preserve-3d');
        expect(scss).toContain('backface-visibility: hidden');
        expect(scss).toContain('-webkit-backface-visibility: hidden');
        expect(scss).toContain('rotateX(180deg)');
        expect(scss).toContain('height 0.36s');
        expect(scss).toContain('prefers-reduced-motion: reduce');
        expect(timelineScss).toContain("@import '../blocks/flip-card'");
    });

    it('客户端：方案②动态量高、上限 min(300px, 65vh)、防重绑定与无限加载补绑', () => {
        expect(client).toContain('MAX_BACK_HEIGHT = 300');
        expect(client).toContain('BACK_HEIGHT_RATIO = 0.65');
        expect(client).toContain('measureBackHeight');
        expect(client).toContain('inner.style.height');
        expect(client).toContain("dataset.flipBound");
        expect(client).toContain('MutationObserver');
        expect(client).toContain('aria-pressed');
        expect(client).toContain('Enter');
        expect(client).toContain('Escape');
        expect(client).toContain("pointerType !== 'mouse'");
        expect(client).toContain('data-flip-scroll');
        expect(client).not.toContain("from 'tippy.js'");
    });
});
