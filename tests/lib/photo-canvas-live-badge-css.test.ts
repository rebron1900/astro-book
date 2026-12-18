import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

/** 取出选择器完全等于 selector 的那一条规则体（同名子选择器不算） */
function ruleBody(css: string, selector: string): string | null {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (match[1].trim() === selector) return match[2];
    }
    return null;
}

describe('漫游画布实况角标的合成开销', () => {
    const css = compile('src/styles/pages/photos.scss', { style: 'expanded', quietDeps: true }).css;

    it('漫游角标不使用 backdrop-filter，改为纯色半透明底', () => {
        const body = ruleBody(css, '.canvas-live-badge');
        expect(body).not.toBeNull();
        expect(body).not.toContain('backdrop-filter');
        expect(body).toContain('rgba(0, 0, 0, 0.62)');
    });

    it('漫游角标不挂 will-change，避免每枚角标各建合成层', () => {
        const body = ruleBody(css, '.canvas-live-badge');
        expect(body).not.toContain('will-change');
    });

    it('静态降级角标与 hover 视频层按约定保持轻量', () => {
        const video = ruleBody(css, '.canvas-live-video');
        expect(video).not.toBeNull();
        expect(video).toContain('pointer-events: none');
        expect(video).toContain('object-fit: cover');
        // 灯箱/降级网格角标是单个静态元素，保留模糊
        const fallback = ruleBody(css, '.canvas-fallback-live');
        expect(fallback).toContain('backdrop-filter');
    });
});
