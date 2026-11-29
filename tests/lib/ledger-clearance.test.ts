import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

/**
 * 时间线行（.ledger-row）在 content-visibility: auto 下的 hover 阴影留白。
 *
 * 这条规则栽过三次：每次都是挂在「.ledger-row + .ledger-row.is-repeat」这种相邻选择器上，
 * 换个容器（月份块、筛选分组、分页追加的行、别的列表）就不生效，同一处裁切又在别的页面复现。
 * 现在留白是行自己的属性，这里把它钉住：谁再把它挪回 `+` 链上，测试就会红。
 */

function ruleBody(css: string, selector: string): string | null {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (match[1].trim() === selector) return match[2];
    }
    return null;
}

const css = compile('src/styles/pages/timeline.scss', { style: 'expanded', quietDeps: true }).css;
const repeatBody = ruleBody(css, '.ledger-row.is-repeat') ?? '';

describe('时间线行的 hover 阴影留白', () => {
    it('留白写在行自己身上，不依赖相邻选择器', () => {
        expect(repeatBody).toContain('padding-block-start: var(--ledger-row-gap)');
        // 卡片下面的软阴影同样会被绘制 containment 裁掉，下面也要留
        expect(repeatBody).toContain('padding-block-end: var(--ledger-shadow-room)');
        expect(repeatBody).toContain('margin-block-start: 0');
    });

    it('相邻行只负责把留白抵回来，间距仍等于 --ledger-row-gap', () => {
        // 重复行自带下留白 → 下一行要减掉它；下一行也是重复行时整段抵消
        expect(ruleBody(css, '.ledger-row.is-repeat + .ledger-row')).toContain(
            'margin-block-start: calc(var(--ledger-row-gap) - var(--ledger-shadow-room))'
        );
        expect(ruleBody(css, '.ledger-row.is-repeat + .ledger-row.is-repeat')).toContain(
            'margin-block-start: calc(-1 * var(--ledger-shadow-room))'
        );
    });

    it('连接线画在行内上内边距里，且有自己的选择器（不靠 + 才画得出来）', () => {
        const connector = ruleBody(css, '.ledger-row.is-repeat::before') ?? '';
        expect(connector).toContain('inset-block-start: 0');
        // 几何（position / 尺寸 / 颜色）必须由两条选择器共用，否则换容器就没有线
        const shared = ruleBody(css, '.ledger-row + .ledger-row::before,\n.ledger-row.is-repeat::before') ?? '';
        expect(shared).toContain('block-size: var(--ledger-row-gap)');
        expect(shared).toContain('background: var(--gray-200)');
    });

    it('窄屏换成更小的间距时，阴影留白跟着一起收，别把负 margin 算成负数', () => {
        expect(css).toContain('--ledger-shadow-room: 1.4rem');
    });
});
