import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const embedScss = readFileSync('src/styles/blocks/_blog-embed.scss', 'utf8');
const customScss = readFileSync('src/styles/_custom.scss', 'utf8');
const reactionScss = readFileSync('src/styles/blocks/_reaction.scss', 'utf8');

function ruleBody(source: string, selectorStart: string): string {
    const start = source.indexOf(selectorStart);
    if (start < 0) throw new Error(`未找到选择器：${selectorStart}`);
    const open = source.indexOf('{', start);
    const close = source.indexOf('}', open);
    return source.slice(open + 1, close);
}

describe('Obsidian callout 折 A + 标准提示色（博客透明混色）样式守卫', () => {
    it('旧 12 色霓虹 --callout-accent 映射与三色收敛规则均已移除', () => {
        for (const neon of ['#448aff', '#00b0ff', '#00bfa5', '#00c853', '#64dd17', '#ff9100', '#ff5252', '#ff1744', '#f50057', '#7c4dff']) {
            expect(customScss).not.toContain(`--callout-accent: ${neon}`);
        }
        expect(customScss).not.toContain('.markdown .callout-info');
        expect(customScss).not.toContain('.markdown .callout-bug');
        expect(embedScss).not.toContain('border-left: 4px solid var(--color-link');
        expect(embedScss).not.toMatch(/^\.callout\s*\{/m);
    });

    it('折 A：details.callout 用 1px 灰边框 + 透明底，summary 标题用正文色且压过原生 summary 负 margin', () => {
        const detailsBody = ruleBody(embedScss, '.markdown details.callout {');
        expect(detailsBody).toContain('border: 1px solid var(--gray-200');
        expect(detailsBody).toContain('border-inline-start: 1px solid var(--gray-200');
        expect(detailsBody).toContain('background: transparent');
        expect(detailsBody).toContain('padding: 1rem');
        expect(detailsBody).not.toContain('--callout-color');

        const summaryBody = ruleBody(embedScss, '.markdown details.callout > summary.callout-title {');
        expect(summaryBody).toContain('margin: -1rem');
        expect(summaryBody).toContain('color: var(--body-font-color');
        expect(ruleBody(embedScss, '.markdown details.callout[open] > summary.callout-title {')).toContain('margin-bottom: 0');
    });

    it('折 A 与非折叠提示块选择器拆开：details 规则不套彩色底，提示色仅命中 div.callout', () => {
        const calloutRules = embedScss.match(/\.markdown [^{]*\.callout[^{]*\{/g) ?? [];
        const coloredTints = calloutRules.filter((sel) => sel.startsWith('.markdown div.callout'));
        expect(coloredTints.length).toBeGreaterThan(0);
        expect(coloredTints.some((sel) => sel.includes('details'))).toBe(false);
        expect(embedScss).not.toContain('.markdown details.callout.callout-info');
    });

    it('非折叠提示块：博客 color-mix 透明混色规则 + 标准 Obsidian 色板', () => {
        const base = ruleBody(embedScss, '.markdown div.callout {');
        expect(base).toContain('border-inline-start: 3px solid');
        expect(base).toContain('color-mix(in srgb, var(--callout-color');
        expect(base).toContain('8%, transparent');

        const expectedHues: Array<[string, string]> = [
            ['.markdown div.callout.callout-note {', '#086ddd'],
            ['.markdown div.callout.callout-info {', '#00b0ff'],
            ['.markdown div.callout.callout-tip {', '#00bfbc'],
            ['.markdown div.callout.callout-success {', '#08b94e'],
            ['.markdown div.callout.callout-question {', '#e0ac00'],
            ['.markdown div.callout.callout-warning {', '#e99700'],
            ['.markdown div.callout.callout-example {', '#7852ee'],
            ['.markdown div.callout.callout-quote {', '#9e9e9e']
        ];
        for (const [selector, hue] of expectedHues) {
            expect(ruleBody(embedScss, selector)).toContain(`--callout-color: ${hue}`);
        }
        for (const cls of ['callout-failure', 'callout-danger', 'callout-bug']) {
            expect(embedScss).toContain(`.markdown div.callout.${cls}`);
        }
        expect(ruleBody(embedScss, ".markdown div.callout[data-callout='important'] {")).toContain('#7852ee');
        expect(ruleBody(embedScss, ".markdown div.callout[data-callout='abstract'],")).toContain('#00b0ff');
    });
});

describe('胶片缩略图高亮描边与窄屏 Reaction 守卫', () => {
    it('缩略图使用内描边（负 outline-offset），不被横向滚动容器裁切', () => {
        const thumbBody = ruleBody(embedScss, '.blog-photos-thumb {');
        expect(thumbBody).toContain('outline-offset: -2px');
        expect(thumbBody).not.toContain('outline-offset: 2px');
    });

    it('窄屏（≤600px）Reaction 卡上不铺胶囊、只在弹窗展示；☺+ 在右下骑缝且仅卡片激活时显示', () => {
        const start = reactionScss.indexOf('@media (max-width: 600px) {');
        expect(start).toBeGreaterThan(0);
        const section = reactionScss.slice(start, reactionScss.indexOf('/* ==========================================================================', start));
        expect(section).not.toContain('position: static');
        expect(section).toContain('.rx-dock:not(.rx-dock--inline) .rx-pills');
        expect(section).toContain('display: none');
        expect(section).toContain('.rx-card.is-rx-active > .rx-dock:not(.rx-dock--inline) .rx-trigger');
        expect(section).not.toContain('inset-block-start: -5px');

        expect(reactionScss).toContain('.rx-popover.is-stats');
        expect(reactionScss).toContain('.rx-stats-grid');
        expect(reactionScss).toContain('.rx-stat.is-mine');

        const clientTs = readFileSync('src/lib/client/reactions.ts', 'utf8');
        expect(clientTs).toContain('is-rx-active');
    });
});
