import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function normalizeSelector(selector: string): string {
    return selector.trim().replace(/\s+/g, ' ').replace(/['"]/g, '');
}

function findRuleBody(css: string, predicate: (selector: string) => boolean): string | null {
    const stripped = stripComments(css);
    for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = normalizeSelector(match[1]);
        if (predicate(selector)) return match[2];
    }
    return null;
}

describe('Artalk 验证码弹窗遮罩样式', () => {
    const css = compile('src/styles/book.scss', { style: 'expanded', quietDeps: true }).css;

    it('仅在 checker 层打开且侧栏未显示时清空 .atk-layer-mask 背景', () => {
        const body = findRuleBody(
            css,
            (s) =>
                s.includes('.atk-layer-item[data-layer-name^=checker-]') &&
                s.includes('.atk-layer-item[data-layer-name=sidebar]') &&
                s.includes('display: none') &&
                s.endsWith('> .atk-layer-mask')
        );
        expect(body).not.toBeNull();
        expect(body).toMatch(/background\s*:\s*transparent/);
    });

    it('清空 checker 弹窗全屏容器 .atk-layer-dialog-wrap 的背景色', () => {
        const body = findRuleBody(
            css,
            (s) =>
                s ===
                '.atk-layer-wrap > .atk-layer-item[data-layer-name^=checker-] > .atk-layer-dialog-wrap'
        );
        expect(body).not.toBeNull();
        expect(body).toMatch(/background\s*:\s*transparent/);
    });

    it('非 iframe 弹窗（图片验证码/管理员校验）保留可读卡片样式，避免误伤全屏 iframe', () => {
        const body = findRuleBody(
            css,
            (s) =>
                s.includes('[data-layer-name^=checker-]') &&
                s.endsWith('> .atk-layer-dialog:not(:has(.atk-checker-iframe-wrap))') &&
                !s.includes('.atk-dark-mode')
        );
        expect(body).not.toBeNull();
        expect(body).toContain('background: var(--body-background)');
        expect(body).toContain('border:');
        expect(body).toContain('box-shadow:');
    });

    it('暗色 .atk-layer-wrap.atk-dark-mode 下的非 iframe 弹窗使用暗色卡片与输入框配色', () => {
        const cardBody = findRuleBody(
            css,
            (s) =>
                s.includes('.atk-layer-wrap.atk-dark-mode') &&
                s.endsWith('> .atk-layer-dialog:not(:has(.atk-checker-iframe-wrap))')
        );
        expect(cardBody).not.toBeNull();
        expect(cardBody).toContain('background: #1e2224');
        expect(cardBody).toContain('color: #fff');

        const inputBody = findRuleBody(
            css,
            (s) =>
                s.includes('.atk-layer-wrap.atk-dark-mode') &&
                s.endsWith('.atk-layer-dialog-content input')
        );
        expect(inputBody).not.toBeNull();
        expect(inputBody).toContain('color: #fff');
    });

    it('iframe 验证码自身背景透明且显式对齐 color-scheme: light', () => {
        const body = findRuleBody(
            css,
            (s) =>
                s.includes('[data-layer-name^=checker-]') &&
                s.endsWith('.atk-checker-iframe-wrap > iframe')
        );
        expect(body).not.toBeNull();
        expect(body).toMatch(/background\s*:\s*transparent/);
        expect(body).toMatch(/color-scheme\s*:\s*light\b/);
    });

    it('未移除全局 --at-color-bg-transl，避免影响错误层与表情分组栏', () => {
        const body = findRuleBody(css, (s) => s === '.artalk, .atk-layer-wrap');
        expect(body).not.toBeNull();
        expect(body).toContain('--at-color-bg-transl: var(--body-background) !important');
    });
});
