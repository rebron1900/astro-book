import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 守卫：文章内嵌卡片必须和首页时间线的标准卡片同款排版。
 *
 * 1900 2026-12-23 验收：「你应该拿首页时间线上的标准卡片做对比，我更喜欢原版的样式」。
 * 根因不是卡片模板，而是文章正文 `.markdown` 的字号 / 行高 / 段距 / h2 / dl 规则渗进了卡片：
 *   - 书影音·运动·健康卡标题 18.8px（时间线 17px）
 *   - 阅读卡书名 24px、作者 12px/16.8px
 *   - dt/dd 行高 22.4px（时间线 14.35px）、段落上下各多 1rem
 * 这些还原规则必须限定在 `.markdown .blog-embed-card` 作用域内，
 * 且时间线页 / /douban / /activity 的卡片排版一行都不能被改。
 */
const embedSource = readFileSync('src/styles/blocks/_blog-embed.scss', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const timelineSource = readFileSync('src/styles/pages/timeline.scss', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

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

const embedRules = topLevelRules(embedSource);
const selectorsOf = (rule: { selector: string }) => rule.selector.split(',').map((selector) => selector.trim());
const bodyOf = (selector: string) => {
    const rule = embedRules.find((item) => selectorsOf(item).includes(selector));
    return rule ? rule.body : null;
};

/** 文章内嵌卡的排版还原选择器（必须存在且限定在 .markdown .blog-embed-card 内） */
const SCOPED_RULES: Array<{ selector: string; expects: RegExp[] }> = [
    { selector: '.markdown .blog-embed-card h2', expects: [/font-size:\s*1\.0625rem/, /line-height:\s*1\.4/] },
    { selector: '.markdown .blog-embed-card p', expects: [/margin-block:\s*0/] },
    { selector: '.markdown .blog-embed-card .excerpt', expects: [/font-size:\s*0\.8125rem/, /line-height:\s*1\.6/] },
    { selector: '.markdown .blog-embed-card dl dt', expects: [/margin-block-start:\s*0/] },
    { selector: '.markdown .blog-embed-card dl dd', expects: [/margin-block-end:\s*0/] },
    { selector: '.markdown .blog-embed-card .kicker', expects: [/font-size:\s*0\.75rem/] },
    { selector: '.markdown .blog-embed-card .rating', expects: [/line-height:\s*1\.15/] },
    { selector: '.markdown .blog-embed-card .memo-content.markdown', expects: [/line-height:\s*1\.72/] },
    { selector: '.markdown .blog-embed-card .memo-photo', expects: [/margin:\s*0/] },
    { selector: '.markdown .blog-embed-card .memo-photo img', expects: [/margin:\s*0/, /border:\s*0/, /border-radius:\s*0/] },
    { selector: '.markdown .blog-embed-card .ledger-post p', expects: [/margin:\s*0\.5rem 0 0/, /font-size:\s*0\.875rem/] },
    { selector: '.markdown .blog-embed-card .reading-card .reading-titleline', expects: [/font-size:\s*1\.5rem/, /line-height:\s*1\.15/] },
];

/** 窄屏（≤4rem×…）首页给书影音卡另有一套字号，文章必须跟同档 */
const MOBILE_RULES: Array<{ selector: string; expects: RegExp[] }> = [
    { selector: '.markdown .blog-embed-card .neodb-card .entry-title', expects: [/font-size:\s*0\.95rem/, /line-height:\s*1\.35/] },
    { selector: '.markdown .blog-embed-card .neodb-card .excerpt', expects: [/font-size:\s*0\.8125rem/] },
];

describe('文章内嵌卡片与首页时间线卡片同款排版', () => {
    it.each(SCOPED_RULES)('$selector 存在且声明正确', ({ selector, expects }) => {
        const body = bodyOf(selector);
        expect(body, `缺少规则 ${selector}`).not.toBeNull();
        for (const expectPattern of expects) expect(body).toMatch(expectPattern);
    });

    it('所有还原规则都限定在 .markdown .blog-embed-card 作用域内', () => {
        for (const { selector } of SCOPED_RULES) {
            expect(selector.startsWith('.markdown .blog-embed-card'), selector).toBe(true);
        }
    });

    it('还原规则不被 @media 包裹（宽窄屏同一口径）', () => {
        const mediaBlocks = [...embedSource.matchAll(/@media[^{]*\{([\s\S]*?)\n\}/g)].map((match) => match[1]);
        for (const { selector } of SCOPED_RULES) {
            expect(mediaBlocks.some((block) => block.includes(selector)), selector).toBe(false);
        }
    });

    it.each(MOBILE_RULES)('窄屏口径与首页一致：$selector', ({ selector, expects }) => {
        const block = embedSource.match(/@media \(max-width: 34rem\) \{([\s\S]*?)\n\}/);
        expect(block, '未找到 34rem 断点').not.toBeNull();
        const mobileRules = topLevelRules(block![1]);
        const rule = mobileRules.find((item) => selectorsOf(item).includes(selector));
        expect(rule, `34rem 内缺少规则 ${selector}`).toBeTruthy();
        for (const expectPattern of expects) expect(rule!.body).toMatch(expectPattern);
    });

    it('窄屏口径写在 @media (max-width: 34rem) 里，和 timeline.scss 同断点', () => {
        const block = embedSource.match(/@media \(max-width: 34rem\) \{([\s\S]*?)\n\}/);
        expect(block, '未找到 34rem 断点').not.toBeNull();
        for (const { selector } of MOBILE_RULES) expect(block![1]).toContain(selector);
        expect(timelineSource).toMatch(/@media \(max-width: 34rem\)/);
    });

    it('文章里不再把卡片组压成时间线的两列网格左半边（会留出右半行空白）', () => {
        // 之前那版修复（把 .neodb-cards / .strava-cards 改单列铺满）已按 1900 的要求撤回，
        // 这里防止它被再次加回来：文章作用域内不允许出现 repeat(2 / 单列铺满以外的网格改写。
        const cardGroupRules = embedRules.filter((rule) =>
            selectorsOf(rule).some((selector) => /\.blog-embed-card .*(neodb-cards|strava-cards)/.test(selector)),
        );
        for (const rule of cardGroupRules) {
            expect(rule.body).not.toMatch(/grid-template-columns/);
        }
    });

    it('时间线页的 neodb / strava 两列网格保持原样', () => {
        expect(timelineSource).toMatch(/\.neodb-cards\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
        expect(timelineSource).toMatch(/\.strava-cards\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    });

    it('时间线页卡片的标题档位仍是 1.0625rem（文章还原以它为准）', () => {
        expect(timelineSource).toMatch(/\.timeline-list \.entry-title,\s*\n\.timeline-list \.book-title\s*\{[^}]*font-size:\s*1\.0625rem/);
    });
});
