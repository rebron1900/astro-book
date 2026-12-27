import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('SeasonalDecor 构建期资源内联与外提按需模块守卫', () => {
    const componentPath = 'src/seasonal/SeasonalDecor.astro';
    const source = readFileSync(componentPath, 'utf8');
    const sleighSrc = readFileSync('src/seasonal/runtime/sleigh.ts', 'utf8');
    const snowCapsSrc = readFileSync('src/seasonal/runtime/snow-caps.ts', 'utf8');
    const snowEngineSrc = readFileSync('src/seasonal/runtime/snow-engine.ts', 'utf8');
    const runtimeIndexSrc = readFileSync('src/seasonal/runtime/index.ts', 'utf8');

    it('驯鹿雪橇 SVG 通过 Vite ?raw 静态导入，禁止运行期按路径读文件（避免预渲染 bundle 路径错位 ENOENT）', () => {
        expect(source).toContain("import sleighSvgRaw from './assets/santa-sleigh.svg?raw'");
        expect(source).not.toMatch(/\breadFileSync\s*\(/);
        expect(source).not.toContain("from 'node:fs'");

        const svgPath = 'src/seasonal/assets/santa-sleigh.svg';
        expect(existsSync(svgPath)).toBe(true);
        const svg = readFileSync(svgPath, 'utf8');
        expect(svg).toContain('<svg');
        expect(svg).toContain('</svg>');
    });

    it('季节运行时脚本已外提为按需加载 ES 模块，SeasonalDecor.astro 仅保留极简入口与 onPageLoad', () => {
        expect(source).toContain('transition:persist="sx-layer-v7"');
        expect(source).toContain("import('./runtime/index')");
        expect(source).toContain("from '../lib/client/mount'");
        expect(source).toContain('onPageLoad(');
        expect(source).not.toContain('snowAndGlowWorkerMain');
        expect(source).not.toContain('buildCapDataUri');
        expect(source).not.toContain("document.addEventListener('astro:page-load'");
        expect(source.length).toBeLessThan(12000);

        // 切离圣诞夜主题时彻底清理：停止雪橇/飘雪/雪盖与监听
        expect(runtimeIndexSrc).toContain('export function deactivateChristmasRuntime()');
        expect(snowCapsSrc).toContain('stripCapStyle');
        expect(snowCapsSrc.match(/function f2\(/g)).toHaveLength(1);
    });

    it('当前已节后下线圣诞主题（ACTIVE_SEASONAL_ID = null），但代码与默认窗口配置保留', async () => {
        const {
            ACTIVE_SEASONAL_ID,
            ACTIVE_SEASONAL,
            SEASONAL_REGISTRY,
            seasonalThemes,
            DEFAULT_SEASONAL_THEME,
            DEFAULT_SEASONAL_UNTIL_MS
        } = await import('../../src/seasonal/config');
        const { themes } = await import('../../src/config/theme');

        expect(ACTIVE_SEASONAL_ID).toBeNull();
        expect(ACTIVE_SEASONAL).toBeNull();
        expect(seasonalThemes).toEqual([]);
        expect(DEFAULT_SEASONAL_THEME).toBe('');
        expect(DEFAULT_SEASONAL_UNTIL_MS).toBe(0);
        expect(themes.some((t) => t.name === 'christmas')).toBe(false);
        expect(themes[themes.length - 1]?.name).toBe('auto');

        // 代码与注册表完整保留，方便次年重新启用
        expect(SEASONAL_REGISTRY.christmas?.theme.name).toBe('christmas');
        expect(SEASONAL_REGISTRY.christmas?.theme.desc).toBe('圣诞夜');
        expect(SEASONAL_REGISTRY.christmas?.defaultThemeUntil).toBe('2026-12-28T00:00:00+08:00');
        expect(existsSync('src/styles/seasonal/_christmas.scss')).toBe(true);
    });

    it('灯泡不再使用 box-shadow 关键帧动画，改由光晕画布承载', () => {
        const scss = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
        expect(scss).not.toContain('@keyframes sx-light-twinkle');
        expect(scss).toContain('.sx-top-glow-canvas');
        expect(scss).toContain('.sx-tree-glow-canvas');
        const bulbBlocks = scss.match(/\.(?:sx-lbulb|sx-tlight)\s*\{[^}]*\}/g) || [];
        expect(bulbBlocks.length).toBeGreaterThanOrEqual(2);
        for (const block of bulbBlocks) {
            expect(block).not.toMatch(/animation[^;]*sx-light/);
        }
    });

    it('雪橇隐藏态暂停 SMIL、仅飞行态施加 will-change，bob 合入 WAAPI 关键帧', () => {
        const scss = readFileSync('src/styles/seasonal/_christmas.scss', 'utf8');
        expect(scss).toMatch(/\.sx-sleigh-bob\s*\{\s*animation:\s*none;/);
        expect(scss).toMatch(/\.sx-sleigh\.is-flying\s*\{[^}]*will-change:\s*transform/);

        expect(sleighSrc).toContain('pauseSleighSmil');
        expect(sleighSrc).toContain('resumeSleighSmil');
        expect(sleighSrc).toContain('bobY');
    });

    it('飘雪与光晕使用 Worker OffscreenCanvas 绘制，按钮积雪用 Map 缓存与 ResizeObserver 且非圣诞零扫描', () => {
        expect(snowEngineSrc).toContain('transferControlToOffscreen');
        expect(snowCapsSrc).toContain('new ResizeObserver(');
        expect(snowCapsSrc).toContain('const capSvgCache = new Map<string, string>()');
        expect(snowCapsSrc).not.toContain('setTimeout(scheduleCapScan');
        expect(snowCapsSrc).toContain('if (!isChristmas()) return');
    });

    it('序列化注入守卫：纯函数工厂自包含，经 toString 重建后结果一致，Worker 主函数自包含', async () => {
        const { sxChristmasMath } = await import('../../src/seasonal/christmas-motion.js');
        const { snowAndGlowWorkerMain } = await import('../../src/seasonal/runtime/snow-engine');
        // 模拟 Blob Worker 的字符串序列化注入
        const rebuilt = new Function(`return (${sxChristmasMath.toString()})()`)();
        const direct = sxChristmasMath();
        expect(rebuilt.sleighBobScreen(0.73, false)).toEqual(direct.sleighBobScreen(0.73, false));
        expect(rebuilt.sleighBobScreen(2.41, true)).toEqual(direct.sleighBobScreen(2.41, true));
        expect(rebuilt.twinkleK(1.234, 3.1, -2.2)).toBeCloseTo(direct.twinkleK(1.234, 3.1, -2.2), 10);
        expect(rebuilt.blurredDiscAlpha(4.2, 5.5, 2)).toBeCloseTo(direct.blurredDiscAlpha(4.2, 5.5, 2), 10);

        // Worker 主函数通过参数接收 mathFactory，自包含且不依赖模块闭包
        const workerFnSrc = snowAndGlowWorkerMain.toString();
        expect(workerFnSrc.length).toBeGreaterThan(1000);
        expect(workerFnSrc).not.toMatch(/\bimport\s*\(/);
        const workerSrc = `(${workerFnSrc})(${sxChristmasMath.toString()});`;
        // 验证拼接后的脚本语法合法（不执行，只校验 Function 构造）
        expect(() => new Function(workerSrc)).not.toThrow();
    });

    it('雪橇 bob 纯函数行为：3.2s 往返周期、3.2s 峰峰间隔、振幅范围、RTL 俯仰反号而上下位移同相', async () => {
        const { sxChristmasMath } = await import('../../src/seasonal/christmas-motion.js');
        const M = sxChristmasMath();

        expect(M.easeInOut(0)).toBe(0);
        expect(M.easeInOut(1)).toBe(1);
        expect(M.easeInOut(0.5)).toBeCloseTo(0.5, 5);
        expect(M.easeInOut(0.25)).toBeLessThan(0.16);

        const samples = 320;
        const ysLtr: number[] = [];
        const ysRtl: number[] = [];
        const degsLtr: number[] = [];
        const degsRtl: number[] = [];
        for (let i = 0; i <= samples; i++) {
            const t = (i / samples) * 3.2;
            const l = M.sleighBobScreen(t, true);
            const r = M.sleighBobScreen(t, false);
            ysLtr.push(l.dy);
            ysRtl.push(r.dy);
            degsLtr.push(l.rotDeg);
            degsRtl.push(r.rotDeg);
            expect(r.dy).toBeCloseTo(l.dy, 10);
            expect(r.rotDeg).toBeCloseTo(-l.rotDeg, 10);
        }
        for (let i = 0; i < samples; i++) {
            expect(M.sleighBobScreen(i * 0.01, true).dy).toBeCloseTo(M.sleighBobScreen(i * 0.01 + 3.2, true).dy, 8);
        }
        expect(Math.min(...ysLtr)).toBeCloseTo(-2, 2);
        expect(Math.max(...ysLtr)).toBeCloseTo(3, 2);
        expect(Math.min(...degsLtr)).toBeCloseTo(-1.2, 2);
        expect(Math.max(...degsLtr)).toBeCloseTo(1.4, 2);
        expect(Math.min(...degsRtl)).toBeCloseTo(-1.4, 2);
        expect(Math.max(...degsRtl)).toBeCloseTo(1.2, 2);

        const findPeaks = (arr: number[]) => {
            const peaks: number[] = [];
            for (let i = 1; i < arr.length - 1; i++) {
                if (arr[i] > arr[i - 1] && arr[i] >= arr[i + 1] && arr[i] > 2.8) peaks.push(i * 0.01);
            }
            return peaks;
        };
        const fineLtr: number[] = [];
        for (let i = 0; i < 640; i++) {
            fineLtr.push(M.sleighBobScreen(i * 0.01, true).dy);
        }
        const yPeaks = findPeaks(fineLtr);
        expect(yPeaks).toHaveLength(2);
        expect(yPeaks[0]).toBeCloseTo(1.6, 1);
        expect(yPeaks[1] - yPeaks[0]).toBeCloseTo(3.2, 1);
        expect(M.sleighBobScreen(yPeaks[0], false).rotDeg).toBeCloseTo(-1.4, 2);
    });

    it('灯泡闪烁与 box-shadow 圆盘模糊纯函数：相位范围、周期、光晕衰减与能量收敛', async () => {
        const { sxChristmasMath } = await import('../../src/seasonal/christmas-motion.js');
        const M = sxChristmasMath();
        for (let t = 0; t < 6; t += 0.05) {
            const k = M.twinkleK(t, 3.2, -1.4);
            expect(k).toBeGreaterThanOrEqual(0);
            expect(k).toBeLessThanOrEqual(1);
            expect(M.twinkleK(t + 3.2, 3.2, -1.4)).toBeCloseTo(k, 8);
        }
        expect(M.twinkleK(0, 4, 0)).toBe(0);
        expect(M.twinkleK(2, 4, 0)).toBeCloseTo(1, 6);
        expect(M.twinkleK(4, 4, 0)).toBeCloseTo(0, 8);

        const outer = 4;
        expect(M.blurredDiscAlpha(0, outer, 2)).toBeCloseTo(1 - Math.exp(-(outer * outer) / 8), 3);
        expect(M.blurredDiscAlpha(0, outer, 0.5)).toBeGreaterThan(0.99);
        expect(M.blurredDiscAlpha(2, outer, 2)).toBeGreaterThan(M.blurredDiscAlpha(5, outer, 2));
        expect(M.blurredDiscAlpha(5, outer, 2)).toBeGreaterThan(M.blurredDiscAlpha(9, outer, 2));
        expect(M.blurredDiscAlpha(20, outer, 2)).toBeLessThan(0.01);
    });

    it('防回归源码守卫：光晕独立 glowDpr、Worker 异步错误先复位 snowRunning、observer 清理与宽高缓存', () => {
        expect(snowEngineSrc).toContain('export function glowDprNow()');
        expect(snowEngineSrc).toContain('Math.min(window.devicePixelRatio || 1, 2)');
        const snowDprLine = snowEngineSrc.match(/dpr:\s*Math\.min\(window\.devicePixelRatio[^\n]+/)?.[0] || '';
        expect(snowDprLine).toContain('SNOW_DPR_CAP');
        expect(snowDprLine).not.toContain('glowDprNow');

        const errIdx = snowEngineSrc.indexOf('workerRef.onerror =');
        const errBlock = snowEngineSrc.slice(errIdx, errIdx + 1100);
        expect(errIdx).toBeGreaterThan(0);
        expect(errBlock).toContain('if (snowWorker !== workerRef) return');
        expect(errBlock.indexOf('snowRunning = false')).toBeLessThan(errBlock.indexOf('syncSnowLoop()'));

        expect(snowCapsSrc).toContain('capResizeObserver.unobserve(el)');
        expect(snowCapsSrc).toContain("Math.round(w * 10) + ':' + Math.round(h * 10)");
        expect(snowCapsSrc).toContain("const sizeKey = Math.round(w * 10) + ':' + Math.round(h * 10);");
    });
});
