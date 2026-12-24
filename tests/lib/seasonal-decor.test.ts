import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('SeasonalDecor 构建期资源内联守卫', () => {
    const componentPath = 'src/seasonal/SeasonalDecor.astro';
    const source = readFileSync(componentPath, 'utf8');

    it('驯鹿雪橇 SVG 通过 Vite ?raw 静态导入，禁止运行期按路径读文件（避免预渲染 bundle 路径错位 ENOENT）', () => {
        expect(source).toContain("import sleighSvgRaw from './assets/santa-sleigh.svg?raw'");
        expect(source).not.toMatch(/\breadFileSync\s*\(/);
        expect(source).not.toContain("from 'node:fs'");

        const svgPath = 'src/seasonal/assets/santa-sleigh.svg';
        expect(existsSync(svgPath)).toBe(true);
        const svg = readFileSync(svgPath, 'utf8');
        expect(svg).toContain('<svg');
        expect(svg).toContain('</svg>');
    });

    it('默认圣诞截止配置保持 2026-12-28 00:00（北京时间）且不改动', async () => {
        const { DEFAULT_SEASONAL_THEME, DEFAULT_SEASONAL_UNTIL_MS } = await import('../../src/seasonal/config');
        expect(DEFAULT_SEASONAL_THEME).toBe('christmas');
        expect(DEFAULT_SEASONAL_UNTIL_MS).toBe(Date.parse('2026-12-28T00:00:00+08:00'));
    });

    it('灯泡不再使用 box-shadow 关键帧动画，改由光晕画布承载', () => {
        const scss = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
        expect(scss).not.toContain('@keyframes sx-light-twinkle');
        expect(scss).toContain('.sx-top-glow-canvas');
        expect(scss).toContain('.sx-tree-glow-canvas');
        const bulbBlocks = scss.match(/\.(?:sx-lbulb|sx-tlight)\s*\{[^}]*\}/g) || [];
        expect(bulbBlocks.length).toBeGreaterThanOrEqual(2);
        for (const block of bulbBlocks) {
            expect(block).not.toMatch(/animation[^;]*sx-light/);
        }
    });

    it('雪橇隐藏态暂停 SMIL、仅飞行态施加 will-change，bob 合入 WAAPI 关键帧', () => {
        const scss = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
        expect(scss).toMatch(/\.sx-sleigh-bob\s*\{\s*animation:\s*none;/);
        expect(scss).toMatch(/\.sx-sleigh\.is-flying\s*\{[^}]*will-change:\s*transform/);

        expect(source).toContain('pauseSleighSmil');
        expect(source).toContain('resumeSleighSmil');
        expect(source).toContain('bobY');
    });

    it('飘雪与光晕使用 Worker OffscreenCanvas 绘制，按钮积雪用 Map 缓存与 ResizeObserver 且非圣诞零扫描', () => {
        expect(source).toContain('transferControlToOffscreen');
        expect(source).toContain('new ResizeObserver(');
        expect(source).toContain('var capSvgCache = new Map()');
        expect(source).not.toContain('setTimeout(scheduleCapScan');
        expect(source).toContain('if (!isChristmas()) return');
        expect(source).toContain('transition:persist="sx-layer-v7"');
    });
});
