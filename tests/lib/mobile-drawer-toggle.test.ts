import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('移动端抽屉复选框不触发回顶', () => {
    const scss = readFileSync('src/styles/main/_shell-base.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_layout-search.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_drawer-responsive.scss', 'utf8') +
        '\n' + readFileSync('src/styles/main/_brand-status.scss', 'utf8');

    it('移动端断点内 #menu-control / #toc-control 固定在视口内，聚焦时不会把页面滚回顶部', () => {
        const block = scss.match(/#menu-control,\s*#toc-control\s*\{([^}]*)\}/);
        expect(block).not.toBeNull();
        const body = block![1];
        expect(body).toMatch(/display:\s*inline;/);
        expect(body).toMatch(/position:\s*fixed;/);
        expect(body).toMatch(/top:\s*0;/);
        expect(body).toMatch(/left:\s*0;/);
    });
});
