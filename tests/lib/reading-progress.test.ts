import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOMParser } from 'linkedom';
import {
    FILAMENT_SPEC,
    buildFilamentPath,
    computeBulbLight,
    createV2ProgressInstance,
    evaluateFilamentPoint,
    renderV2Progress
} from '../../src/lib/client/toc';

describe('ReadingProgress V2 模板与样式结构约束', () => {
    const astro = readFileSync('src/components/islands/ReadingProgress.astro', 'utf8');
    const scss = readFileSync('src/styles/blocks/_article-toc.scss', 'utf8');

    it('保留进度条无障碍属性、日期与阅读时长，且 SVG 内禁止硬编码 id（兼容桌面+移动端双实例）', () => {
        expect(astro).toContain('role="progressbar"');
        expect(astro).toContain('aria-valuemin="0"');
        expect(astro).toContain('aria-valuemax="100"');
        expect(astro).toContain('aria-valuenow="0"');
        expect(astro).toContain('viewBox="0 0 224 26"');
        expect(astro).toContain('pathLength="100"');
        expect(astro).toContain('{date}');
        expect(astro).toContain('{readingMinutes} min');

        const svgMatch = astro.match(/<svg[\s\S]*?<\/svg>/);
        expect(svgMatch).not.toBeNull();
        expect(svgMatch![0]).not.toMatch(/\sid\s*=/);
    });

    it('防 100% 闪回起点：外层 .v2-bulb-group 只做静态 translate/scale，内层 .v2-bulb-anim 才挂 v2Ignite 动画', () => {
        expect(astro).toMatch(/<g\s+class="v2-bulb-group"\s+transform="translate\(200,\s*1\)\s+scale\(0\.92\)">\s*<g\s+class="v2-bulb-anim">/);
        expect(scss).toMatch(/\.v2-bulb-anim\s*\{[^}]*transform-origin:\s*12px\s+11px;/);
        expect(scss).toMatch(/\.v2-wrap\.is-full\s+\.v2-bulb-anim\s*\{[^}]*animation:\s*v2Ignite/);
        // 严禁把 animation 挂在外层 .v2-bulb-group 上
        expect(scss).not.toMatch(/\.v2-bulb-group\s*\{[^}]*animation:/);
        expect(scss).not.toMatch(/\.v2-wrap\.is-full\s+\.v2-bulb-group/);
    });

    it('覆盖全主题适配、减弱动态禁用动画，且严禁使用 drop-shadow', () => {
        expect(scss).toContain('html.onojyun .toc-progress');
        expect(scss).toContain('html.dark .toc-progress');
        expect(scss).toContain('html.christmas .toc-progress');
        expect(scss).toContain('html.yayu .toc-progress');
        expect(scss).toContain('html.yuhang .toc-progress');
        expect(scss).toContain('html.herblue .toc-progress');
        expect(scss).toContain('html.dbushell .toc-progress');
        expect(scss).toContain('html.auto .toc-progress');
        expect(scss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
        expect(scss).not.toMatch(/drop-shadow\s*\(/);
    });
});

describe('ReadingProgress V2 钨丝路径与点亮曲线逻辑', () => {
    it('生成 18 段正负交替 Q 贝塞尔曲折钨丝路径，起止点精确落在 x=5..198, y=13', () => {
        const d = buildFilamentPath();
        expect(d.startsWith('M 5.0 13.0 ')).toBe(true);
        const qCount = (d.match(/\sQ\s/g) ?? []).length;
        expect(qCount).toBe(FILAMENT_SPEC.waves);
        expect(d.endsWith(' 198.0 13.0')).toBe(true);

        const start = evaluateFilamentPoint(0);
        const end = evaluateFilamentPoint(1);
        expect(start.x).toBeCloseTo(5, 3);
        expect(start.y).toBeCloseTo(13, 3);
        expect(end.x).toBeCloseTo(198, 3);
        expect(end.y).toBeCloseTo(13, 3);
    });

    it('0% / 58% / 95% / 100% 各进度档位的点亮曲线与状态标志准确', () => {
        const s0 = computeBulbLight(0);
        expect(s0.isZero).toBe(true);
        expect(s0.isFull).toBe(false);
        expect(s0.sparkActive).toBe(false);
        expect(s0.bulbK).toBe(0);
        expect(s0.raysOpacity).toBe(0);

        const s58 = computeBulbLight(58);
        expect(s58.isZero).toBe(false);
        expect(s58.isFull).toBe(false);
        expect(s58.sparkActive).toBe(true);
        expect(s58.bulbK).toBe(0);
        expect(s58.raysOpacity).toBe(0);

        const s75 = computeBulbLight(75);
        expect(s75.bulbK).toBeCloseTo(((75 - 60) / 40) * 0.3, 5);
        expect(s75.raysOpacity).toBe(0);

        const s95 = computeBulbLight(95);
        expect(s95.bulbK).toBeGreaterThan(0.4);
        expect(s95.raysOpacity).toBeCloseTo(3 / 8, 5);
        expect(s95.isFull).toBe(false);

        const s100 = computeBulbLight(100);
        expect(s100.isZero).toBe(false);
        expect(s100.isFull).toBe(true);
        expect(s100.sparkActive).toBe(false);
        expect(s100.bulbK).toBeCloseTo(1, 5);
        expect(s100.raysOpacity).toBeCloseTo(1, 5);
    });

    it('隐藏容器（无 getTotalLength）下渲染不报错，双实例同步更新 dashoffset、火花与灯泡着色', () => {
        const snippet = `
            <div class="v2-wrap is-zero" data-toc-progress-v2>
                <svg class="v2-svg" viewBox="0 0 224 26">
                    <path class="v2-base-path" d="${buildFilamentPath()}" />
                    <path class="v2-hot-path" d="${buildFilamentPath()}" pathLength="100" />
                    <circle class="v2-spark-halo" cx="5" cy="13" r="2.6" />
                    <circle class="v2-spark" cx="5" cy="13" r="1.7" />
                    <g class="v2-bulb-group" transform="translate(200, 1) scale(0.92)">
                        <g class="v2-bulb-anim">
                            <g class="v2-rays"></g>
                            <circle class="v2-halo-svg" cx="12" cy="9.5" r="13" />
                            <path class="b-glass" fill="transparent" stroke="var(--lamp-line)" />
                            <path class="b-fil" stroke="var(--lamp-line)" stroke-width="1.1" />
                            <path class="b-base" stroke="var(--lamp-line)" />
                        </g>
                    </g>
                </svg>
            </div>
        `;
        const doc = new DOMParser().parseFromString(`<html><body>${snippet}${snippet}</body></html>`, 'text/html');
        const instances = Array.from(doc.querySelectorAll('[data-toc-progress-v2]')).map((el) =>
            createV2ProgressInstance(el as unknown as HTMLElement)
        );
        expect(instances).toHaveLength(2);

        // 0% 静置态
        instances.forEach((inst) => renderV2Progress(inst, 0));
        instances.forEach((inst) => {
            expect(inst.wrap.classList.contains('is-zero')).toBe(true);
            expect(inst.wrap.classList.contains('is-full')).toBe(false);
            expect(inst.hotPath!.style.opacity).toBe('0');
            expect(inst.spark!.style.opacity).toBe('0');
            expect(inst.glass!.getAttribute('fill')).toBe('transparent');
        });

        // 58% 中间滚动态
        instances.forEach((inst) => renderV2Progress(inst, 58));
        instances.forEach((inst) => {
            expect(inst.wrap.classList.contains('is-zero')).toBe(false);
            expect(inst.wrap.classList.contains('is-spark-active')).toBe(true);
            expect(inst.hotPath!.style.strokeDashoffset).toBe('42.00');
            expect(inst.hotPath!.style.opacity).toBe('1');
            expect(inst.spark!.style.opacity).toBe('1');
            expect(Number(inst.spark!.getAttribute('cx'))).toBeGreaterThan(100);
        });

        // 100% 点亮满格态
        instances.forEach((inst) => renderV2Progress(inst, 100));
        instances.forEach((inst) => {
            expect(inst.wrap.classList.contains('is-full')).toBe(true);
            expect(inst.wrap.classList.contains('is-spark-active')).toBe(false);
            expect(inst.hotPath!.style.strokeDashoffset).toBe('0.00');
            expect(inst.spark!.style.opacity).toBe('0');
            expect(inst.rays!.style.opacity).toBe('1.000');
            expect(inst.glass!.getAttribute('fill')).toBe('var(--glass-tint-hi)');
            expect(inst.fil!.getAttribute('stroke')).toContain('var(--lamp-core)');
            expect(inst.base!.getAttribute('stroke')).toContain('var(--bulb-socket)');
        });
    });
});
