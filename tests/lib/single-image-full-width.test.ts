import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 守卫：文章单图（≥260px）必须是「全端」铺满正文列宽。
 * 曾经把 width: 100% 只写在 @media (max-width: 640px) 里，
 * 结果宽屏下 660×989 的 kg-image-card 只渲染 662px（正文列 729px），1900 验收时被打回。
 */
const source = readFileSync('src/styles/blocks/_blog-embed.scss', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 取大括号深度为 0（不在任何 @media / 嵌套规则里）的规则：选择器 → 规则体 */
function topLevelRules(css: string): Array<{ selector: string; body: string }> {
    const rules: Array<{ selector: string; body: string }> = [];
    let depth = 0;
    let selectorStart = 0;
    let bodyStart = -1;
    for (let i = 0; i < css.length; i += 1) {
        const ch = css[i];
        if (ch === '{') {
            depth += 1;
            if (depth === 1) bodyStart = i + 1;
            continue;
        }
        if (ch === '}') {
            if (depth === 1 && bodyStart >= 0) {
                rules.push({ selector: css.slice(selectorStart, bodyStart - 1).trim(), body: css.slice(bodyStart, i) });
                selectorStart = i + 1;
                bodyStart = -1;
            }
            depth -= 1;
        }
    }
    return rules;
}

const rules = topLevelRules(source);
/** 一条规则的选择器列表（逗号分组拆开，逐个 trim） */
const selectorsOf = (rule: { selector: string }) => rule.selector.split(',').map((selector) => selector.trim());
const bodyOf = (selector: string) => rules.find((rule) => selectorsOf(rule).includes(selector))?.body ?? null;

const FULL_WIDTH_SELECTORS = [
    '.markdown .kg-image-card > img:not([data-img-narrow])',
    '.markdown > p > img:only-child:not([data-img-narrow])',
    '.markdown > p > a:only-child > img:only-child:not([data-img-narrow])'
];

describe('文章单图全宽（全端生效）', () => {
    it.each(FULL_WIDTH_SELECTORS)('%s 在顶层规则里 width: 100%', (selector) => {
        const body = bodyOf(selector);
        expect(body).not.toBeNull();
        expect(body).toMatch(/width:\s*100%/);
        expect(body).toMatch(/height:\s*auto/);
    });

    it('相册单图行同样全端 width: 100%', () => {
        const body = bodyOf('.blog-gallery-row--single > .blog-gallery-item > .blog-gallery-img');
        expect(body).not.toBeNull();
        expect(body).toMatch(/width:\s*100%/);
        expect(body).toMatch(/height:\s*auto/);
    });

    it('全宽规则不再被 @media 包裹（去掉 640px 那个容易退化的块）', () => {
        const mediaBlocks = [...source.matchAll(/@media[^{]*\{([\s\S]*?)\n\}/g)].map((m) => m[1]);
        for (const selector of FULL_WIDTH_SELECTORS) {
            expect(mediaBlocks.some((block) => block.includes(selector))).toBe(false);
        }
    });

    it('<260px 的小图（data-img-narrow）保持原宽居中，不被拉糊', () => {
        const narrow = rules.filter((rule) => rule.body.includes('margin-inline: auto') && !/(^|[^-])width:\\s*100%/.test(rule.body));
        const selector = narrow.flatMap(selectorsOf).join('\n');
        expect(selector).toContain('.markdown .kg-image-card > img[data-img-narrow]');
        expect(selector).toContain('.markdown > p > img:only-child[data-img-narrow]');
        expect(selector).toContain('.blog-gallery-row--single > .blog-gallery-item > .blog-gallery-img[data-img-narrow]');
        const body = bodyOf('.markdown .kg-image-card > img[data-img-narrow]') ?? '';
        expect(body).toMatch(/(^|[^-])width:\s*auto/);
        expect(body).toMatch(/margin-inline:\s*auto/);
    });
});
