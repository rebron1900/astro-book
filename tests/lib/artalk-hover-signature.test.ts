import { readFileSync, readdirSync } from 'node:fs';
import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

describe('Artalk hover 描边跟随站点主题签名', () => {
    const css = compile('src/styles/blocks/comments.scss', { style: 'expanded', quietDeps: true }).css.replace(/\/\*[\s\S]*?\*\//g, '');
    const blocks = css.match(/[^{}]*\{[^{}]*\}/g) || [];
    const ruleBody = (selector: string) =>
        blocks
            .filter((b) => b.split('{')[0].split(',').some((s) => s.trim() === selector))
            .map((b) => b.split('{')[1].slice(0, -1))
            .join('\n');

    it('统一 hover 令牌为 34% --color-link 混入 --surface-card-border', () => {
        expect(ruleBody('.at-bubble')).toContain('--bubble-hover-bd: color-mix(in srgb, var(--color-link) 34%, var(--surface-card-border))');
        for (const sel of [
            '.at-bubble > .atk-main-editor:hover',
            '.at-bubble .atk-bottom .atk-plug-btn-wrap .atk-plug-btn:hover',
            '.at-bubble .atk-editor-plug-preview:hover',
            '.at-bubble .atk-editor-plug-emoticons > .atk-grp-switcher > span:hover',
            '.at-bubble .atk-list-header .atk-dropdown-wrap:hover .atk-dropdown',
            '.at-bubble .atk-list-read-more .atk-list-read-more-inner:hover',
            '.at-bubble .atk-height-limit-btn:hover',
            '.at-bubble .atk-actions:hover'
        ]) {
            expect(ruleBody(sel), sel).toContain('border-color: var(--bubble-hover-bd)');
        }
    });

    it('访客/管理员气泡 hover 描边用主题链接色且混色两端不透明（箭头零接缝）', () => {
        const tokens = ruleBody('.at-bubble');
        expect(tokens).toContain('--b-v-bd-hover: color-mix(in srgb, var(--color-link) 34%, var(--surface-card));');
        expect(tokens).toContain('--b-a-bd-hover: color-mix(in srgb, var(--color-link) 34%, var(--surface-card));');
        expect(tokens).not.toMatch(/--b-[va]-bd-hover:[^;]*transparent/);
    });

    it('不破坏上一轮 4 项成果且无新增硬编码色值', () => {
        const dir = 'src/styles/blocks/comments';
        for (const file of readdirSync(dir).filter((n) => n.endsWith('.scss'))) {
            const code = readFileSync(`${dir}/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
            expect(code.match(/#[0-9a-fA-F]{3,8}\b/g), `${file} 不应残留写死 hex 色值`).toBeNull();
        }
        expect(ruleBody('.at-bubble > .atk-main-editor > .atk-bottom')).toContain('padding: 4px 14px 8px');
        expect(ruleBody('.at-bubble .atk-editor-plug-preview')).toContain('border: 1px solid var(--surface-card-border)');
        expect(ruleBody('.at-bubble .atk-bottom .atk-plug-btn-wrap .atk-plug-btn.active')).toContain('border-color: transparent');
        expect(ruleBody('.at-bubble > .atk-main-editor:focus-within')).toContain('box-shadow: 0 0 0 3px var(--bubble-link-soft)');
    });
});
