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
});
