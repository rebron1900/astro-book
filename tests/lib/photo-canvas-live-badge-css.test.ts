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

    it('hover 预览状态复用灯箱实况的脉冲动画与金色高亮，加载只动画 SVG opacity', () => {
        const loading = ruleBody(css, '.canvas-live-badge.is-loading .canvas-live-icon');
        expect(loading).not.toBeNull();
        expect(loading).toContain('animation: plb-live-pulse 900ms ease-in-out infinite');
        const playing = ruleBody(css, '.canvas-live-badge.is-playing');
        expect(playing).not.toBeNull();
        expect(playing).toContain('#ffd166');
        // 脉冲 keyframes 与灯箱共用同一份定义（只出现一次），且只改 opacity
        const keyframes = css.match(/@keyframes plb-live-pulse\s*\{[\s\S]*?\n\}/g) ?? [];
        expect(keyframes.length).toBe(1);
        expect(keyframes[0]).toContain('opacity: 0.35');
        expect(keyframes[0]).toContain('opacity: 1');
        expect(keyframes[0]).not.toContain('transform');
        // 灯箱按钮仍使用同一 keyframes，不出现数值漂移
        const lightboxLoading = ruleBody(css, '.plb-live-btn.is-loading .plb-live-icon');
        expect(lightboxLoading).toContain('animation: plb-live-pulse 900ms ease-in-out infinite');
    });

    it('播放中图标为 2s 匀速自旋转：灯箱按钮与漫游角标共用同一 keyframes', () => {
        const spinFrames = css.match(/@keyframes plb-live-spin\s*\{[\s\S]*?\n\}/g) ?? [];
        expect(spinFrames.length).toBe(1);
        expect(spinFrames[0]).toContain('rotate(0deg)');
        expect(spinFrames[0]).toContain('rotate(360deg)');

        const canvasPlaying = ruleBody(css, '.canvas-live-badge.is-playing .canvas-live-icon-wrap');
        expect(canvasPlaying).not.toBeNull();
        expect(canvasPlaying).toContain('animation: plb-live-spin 2s linear infinite');
        const canvasWrap = ruleBody(css, '.canvas-live-icon-wrap');
        expect(canvasWrap).toContain('transform-origin: 50% 50%');

        const lightboxPlaying = ruleBody(css, '.plb-live-btn.is-playing .plb-live-icon-wrap');
        expect(lightboxPlaying).not.toBeNull();
        expect(lightboxPlaying).toContain('animation: plb-live-spin 2s linear infinite');
    });

    it('移动端顶栏按钮（实况与同组玻璃按钮）统一缩到 2rem', () => {
        const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
        const mobile = stripped.slice(stripped.indexOf('@media (max-width: 36rem)'));
        expect(mobile).toMatch(/\.plb-actions \.plb-glass\s*,\s*\.plb-live-btn\s*\{[^}]*inline-size: 2rem[^}]*block-size: 2rem/);
    });

    it('实况按钮悬浮/按压只改颜色，不做几何位移或缩放（避免按钮边缘命中区域抖动）', () => {
        const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
        const liveRules = Array.from(stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)).filter((match) =>
            match[1].includes('.plb-live-btn')
        );
        for (const [, selector, body] of liveRules) {
            if (selector.includes('.plb-live-icon') || selector.includes('[hidden]')) continue;
            expect(body).not.toMatch(/(^|[;\s])transform\s*:/);
        }
        expect(stripped).toContain('@media (hover: hover) and (pointer: fine)');
        const hoverRule = liveRules.find((match) => match[1].trim() === '.plb-live-btn:hover');
        expect(hoverRule?.[2]).toContain('color');
        const hoverGlass = liveRules.find((match) => match[1].trim() === '.plb-live-btn:hover::before');
        expect(hoverGlass?.[2]).toContain('background');
        const activeRule = liveRules.find((match) => match[1].trim() === '.plb-live-btn:active::before');
        expect(activeRule?.[2]).toContain('background');
    });

    it('实况按钮的玻璃底（backdrop-filter）独立到伪元素，图标旋转不嵌套在模糊合成层里', () => {
        const base = ruleBody(css, '.plb-live-btn');
        expect(base).not.toBeNull();
        expect(base).not.toContain('backdrop-filter');
        expect(base).toContain('isolation: isolate');
        const glass = ruleBody(css, '.plb-live-btn::before');
        expect(glass).not.toBeNull();
        expect(glass).toContain('backdrop-filter');
        expect(glass).toContain('border-radius: inherit');
        expect(glass).toContain('pointer-events: none');
    });

    it('播放入口把旋转放在普通 HTML 包裹层上，原点始终是盒中心且不接管指针事件', () => {
        const wrap = ruleBody(css, '.plb-live-icon-wrap');
        expect(wrap).not.toBeNull();
        expect(wrap).toContain('position: absolute');
        expect(wrap).toContain('inset: 0');
        expect(wrap).toContain('margin: auto');
        expect(wrap).toContain('display: grid');
        expect(wrap).toContain('place-items: center');
        expect(wrap).toContain('transform-origin: 50% 50%');
        expect(wrap).toContain('pointer-events: none');
        const icon = ruleBody(css, '.plb-live-icon');
        expect(icon).not.toBeNull();
        expect(icon).toContain('pointer-events: none');
        // SVG 自身不再承担旋转原点，避免不同 Chromium 对 view-box 的解析差异
        expect(icon).not.toContain('transform-box');
        expect(icon).not.toContain('transform-origin');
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
