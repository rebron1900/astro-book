import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

/**
 * 时间线行的连接线与 hover 阴影留白。
 *
 * 这条规则栽过好几次，根因只有一个：行上开了 content-visibility: auto（省屏外渲染），
 * 它自带绘制 containment，会把**行盒以外**的东西裁掉；而连接线原来是画在上外边距里的
 * （inset-block-start: -gap），于是那一段从来画不出来，只剩图标下方那截「铁轨」可见——
 * 每天开头的日期行留白最大，看起来就是「线断了」。
 *
 * 现在行间距整段搬进行内的上内边距：线落在 padding box 里画得出来，等量负 margin 把
 * 内容位置、行距和线的绝对位置全部还原；卡片上移 1px + 18px 的 hover 阴影也有地方画。
 * 谁再把它挪回外边距（-gap）或改回「只给 is-repeat 留空间」，测试就会红。
 */

function ruleBody(css: string, selector: string): string | null {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (match[1].trim() === selector) return match[2];
    }
    return null;
}

const css = compile('src/styles/pages/timeline.scss', { style: 'expanded', quietDeps: true }).css;

describe('时间线行的连接线与留白', () => {
    it('行间距放在行内上内边距里，连接线不再落到行盒外', () => {
        const spacing = ruleBody(css, '.ledger-row + .ledger-row') ?? '';
        expect(spacing).toContain('padding-block-start: var(--ledger-row-gap)');
        expect(spacing).toContain('margin-block-start: 0');
    });

    it('连接线整段落在上内边距里（0 → gap），且和原来同一个位置', () => {
        const line = ruleBody(css, '.ledger-row + .ledger-row::before') ?? '';
        expect(line).toContain('inset-block-start: 0');
        expect(line).toContain('block-size: var(--ledger-row-gap)');
        expect(line).toContain('background: var(--gray-200)');
    });

    it('没有任何规则把线画到行盒外（那是被裁掉的那一版）', () => {
        expect(css).not.toMatch(/inset-block-start: calc\(-1 \* var\(--ledger-row-gap\)\)/);
    });

    it('不要整天重画一条「行到底的线」+ 遮挡日期图标：那会改掉原来的观感', () => {
        expect(ruleBody(css, '.ledger-row::before')).toBeNull();
        expect(ruleBody(css, '.ledger-date::before')).toBeNull();
        expect(ruleBody(css, '.rail-marker::before')).toBeNull();
    });

    it('窄屏换成更小的行距时，线跟着一起收', () => {
        expect(css).toContain('--ledger-row-gap: 1.4rem');
    });
});
