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

    it('播放中图标为 steps 突变自旋转：灯箱按钮与漫游角标共用同一 keyframes', () => {
        const spinFrames = css.match(/@keyframes plb-live-step-spin\s*\{[\s\S]*?\n\}/g) ?? [];
        expect(spinFrames.length).toBe(1);
        expect(spinFrames[0]).toContain('rotate(0deg)');
        expect(spinFrames[0]).toContain('rotate(360deg)');

        const canvasPlaying = ruleBody(css, '.canvas-live-badge.is-playing .canvas-live-icon');
        expect(canvasPlaying).not.toBeNull();
        expect(canvasPlaying).toContain('animation: plb-live-step-spin 1.2s steps(4) infinite');
        expect(canvasPlaying).toContain('transform-origin: 50% 50%');

        const lightboxPlaying = ruleBody(css, '.plb-live-btn.is-playing .plb-live-icon');
        expect(lightboxPlaying).not.toBeNull();
        expect(lightboxPlaying).toContain('animation: plb-live-step-spin 1.2s steps(4) infinite');
    });

    it('移动端实况按钮与其他顶栏按钮同尺寸，且触屏不保留 hover/active 位移', () => {
        const rules = Array.from(css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g));
        const mobileSized = rules.some((match) => {
            const selector = match[1].trim();
            const body = match[2];
            return (
                selector.includes('.plb-live-btn') &&
                body.includes('inline-size: 2rem') &&
                body.includes('block-size: 2rem')
            );
        });
        expect(mobileSized).toBe(true);
        expect(css).toContain('@media (hover: hover) and (pointer: fine)');
        expect(css).toContain('@media (hover: none), (pointer: coarse)');
        const touchReset = rules.find(
            (match) =>
                match[1].includes('.plb-live-btn:hover') &&
                match[1].includes('.plb-live-btn:active')
        );
        expect(touchReset?.[2]).toContain('transform: none');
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
