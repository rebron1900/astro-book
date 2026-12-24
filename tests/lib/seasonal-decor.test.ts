import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('SeasonalDecor 构建期资源内联守卫', () => {
    const componentPath = 'src/seasonal/SeasonalDecor.astro';
    const source = readFileSync(componentPath, 'utf8');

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

    it('默认圣诞截止配置保持 2026-12-28 00:00（北京时间）且不改动', async () => {
        const { DEFAULT_SEASONAL_THEME, DEFAULT_SEASONAL_UNTIL_MS } = await import('../../src/seasonal/config');
        expect(DEFAULT_SEASONAL_THEME).toBe('christmas');
        expect(DEFAULT_SEASONAL_UNTIL_MS).toBe(Date.parse('2026-12-28T00:00:00+08:00'));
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

        expect(source).toContain('pauseSleighSmil');
        expect(source).toContain('resumeSleighSmil');
        expect(source).toContain('bobY');
    });

    it('飘雪与光晕使用 Worker OffscreenCanvas 绘制，按钮积雪用 Map 缓存与 ResizeObserver 且非圣诞零扫描', () => {
        expect(source).toContain('transferControlToOffscreen');
        expect(source).toContain('new ResizeObserver(');
        expect(source).toContain('var capSvgCache = new Map()');
        expect(source).not.toContain('setTimeout(scheduleCapScan');
        expect(source).toContain('if (!isChristmas()) return');
        expect(source).toContain('transition:persist="sx-layer-v7"');
    });

    it('序列化注入守卫：纯函数工厂自包含，经 toString 重建后结果一致，Worker 主函数自包含', async () => {
        const { sxChristmasMath } = await import('../../src/seasonal/christmas-motion.js');
        // 模拟 Astro 内联 prelude 与 Blob Worker 的字符串序列化注入
        const rebuilt = new Function(`return (${sxChristmasMath.toString()})()`)();
        const direct = sxChristmasMath();
        expect(rebuilt.sleighBobScreen(0.73, false)).toEqual(direct.sleighBobScreen(0.73, false));
        expect(rebuilt.sleighBobScreen(2.41, true)).toEqual(direct.sleighBobScreen(2.41, true));
        expect(rebuilt.twinkleK(1.234, 3.1, -2.2)).toBeCloseTo(direct.twinkleK(1.234, 3.1, -2.2), 10);
        expect(rebuilt.blurredDiscAlpha(4.2, 5.5, 2)).toBeCloseTo(direct.blurredDiscAlpha(4.2, 5.5, 2), 10);

        // Worker 主函数体源码不包含模块闭包引用（除注入的 sxChristmasMath 外）
        const workerStart = source.indexOf('function snowAndGlowWorkerMain()');
        const workerEnd = source.indexOf('function glowDprNow()', workerStart);
        const workerSrc = source.slice(workerStart, workerEnd);
        expect(workerSrc.length).toBeGreaterThan(1000);
        expect(workerSrc).toContain('var M = sxChristmasMath();');
        expect(workerSrc).not.toMatch(/\bimport\s*\(/);
    });

    it('雪橇 bob 纯函数行为：3.2s 往返周期、3.2s 峰峰间隔、振幅范围、RTL 俯仰反号而上下位移同相', async () => {
        const { sxChristmasMath } = await import('../../src/seasonal/christmas-motion.js');
        const M = sxChristmasMath();

        // 与 CSS ease-in-out 关键点一致
        expect(M.easeInOut(0)).toBe(0);
        expect(M.easeInOut(1)).toBe(1);
        expect(M.easeInOut(0.5)).toBeCloseTo(0.5, 5);
        // ease-in-out 前慢后快：x=0.25 时 y 应明显小于线性 0.25
        expect(M.easeInOut(0.25)).toBeLessThan(0.16);

        // 采样 3.2s 整周期 + 下一周期，验证严格周期性与 1.6s 不重复（排除频率翻倍 bug）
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
            // dy 与 ltr 完全一致，rotDeg 在 RTL 反号（镜像俯仰关系）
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

        // 峰峰间隔必须为 3.2s（若按 1.6s 整周期正弦写错会在 0.8s/2.4s 各出峰）
        const findPeaks = (arr: number[]) => {
            const peaks: number[] = [];
            for (let i = 1; i < arr.length - 1; i++) {
                if (arr[i] > arr[i - 1] && arr[i] >= arr[i + 1] && arr[i] > 2.8) peaks.push(i * 0.01);
            }
            return peaks;
        };
        const fineLtr: number[] = [];
        const fineDegRtl: number[] = [];
        for (let i = 0; i < 640; i++) {
            fineLtr.push(M.sleighBobScreen(i * 0.01, true).dy);
            fineDegRtl.push(M.sleighBobScreen(i * 0.01, false).rotDeg);
        }
        const yPeaks = findPeaks(fineLtr);
        expect(yPeaks).toHaveLength(2); // 0~6.4s 内 t≈1.6 与 t≈4.8 两个峰
        expect(yPeaks[0]).toBeCloseTo(1.6, 1);
        expect(yPeaks[1] - yPeaks[0]).toBeCloseTo(3.2, 1);
        // RTL 位移峰值时刻（1.6s）正好是屏幕俯仰最小值时刻（反相）
        expect(M.sleighBobScreen(yPeaks[0], false).rotDeg).toBeCloseTo(-1.4, 2);
    });

    it('灯泡闪烁与 box-shadow 圆盘模糊纯函数：相位范围、周期、光晕衰减与能量收敛', async () => {
        const { sxChristmasMath } = await import('../../src/seasonal/christmas-motion.js');
        const M = sxChristmasMath();
        // 闪烁 k ∈ [0,1]，dur 周期后回到同值，delay 负值等效相位平移
        for (let t = 0; t < 6; t += 0.05) {
            const k = M.twinkleK(t, 3.2, -1.4);
            expect(k).toBeGreaterThanOrEqual(0);
            expect(k).toBeLessThanOrEqual(1);
            expect(M.twinkleK(t + 3.2, 3.2, -1.4)).toBeCloseTo(k, 8);
        }
        // 0%/50%/100% 关键点对应暗相 0、亮相 1（twinkleK 内部把 u∈[0,0.5] 映射到 easeInOut(2u)）
        // delay=0 时 t=0 为 0，t=dur/2 为 1，t=dur 回到 0
        expect(M.twinkleK(0, 4, 0)).toBe(0);
        expect(M.twinkleK(2, 4, 0)).toBeCloseTo(1, 6);
        expect(M.twinkleK(4, 4, 0)).toBeCloseTo(0, 8);

        // 模糊圆盘轮廓：盘内高、盘外随半径单调衰减、sigma 增大时外圈更宽
        const outer = 4;
        // ρ=0 处圆盘高斯卷积有解析解 1 - exp(-R²/(2σ²))
        expect(M.blurredDiscAlpha(0, outer, 2)).toBeCloseTo(1 - Math.exp(-(outer * outer) / 8), 3);
        expect(M.blurredDiscAlpha(0, outer, 0.5)).toBeGreaterThan(0.99);
        expect(M.blurredDiscAlpha(2, outer, 2)).toBeGreaterThan(M.blurredDiscAlpha(5, outer, 2));
        expect(M.blurredDiscAlpha(5, outer, 2)).toBeGreaterThan(M.blurredDiscAlpha(9, outer, 2));
        expect(M.blurredDiscAlpha(20, outer, 2)).toBeLessThan(0.01);
    });

    it('防回归源码守卫：光晕独立 glowDpr、Worker 异步错误先复位 snowRunning、observer 清理与宽高缓存', () => {
        expect(source).toContain('function glowDprNow()');
        expect(source).toContain('Math.min(window.devicePixelRatio || 1, 2)');
        // glowDpr 独立于雪花 SNOW_DPR_CAP=1
        const snowDprLine = source.match(/dpr:\s*Math\.min\(window\.devicePixelRatio[^\n]+/)?.[0] || '';
        expect(snowDprLine).toContain('SNOW_DPR_CAP');
        expect(snowDprLine).not.toContain('glowDprNow');

        // onerror 分支先置 snowRunning = false 再启动兜底，且幂等守卫防迟到错误重复触发
        const errIdx = source.indexOf('workerRef.onerror = function');
        const errBlock = source.slice(errIdx, errIdx + 1100);
        expect(errIdx).toBeGreaterThan(0);
        expect(errBlock).toContain('if (snowWorker !== workerRef) return');
        expect(errBlock.indexOf('snowRunning = false')).toBeLessThan(errBlock.indexOf('syncSnowLoop()'));

        // observer unobserve 与宽高双维度 sizeKey
        expect(source).toContain('capResizeObserver.unobserve(el)');
        expect(source).toContain('Math.round(w * 10) + \':\' + Math.round(h * 10)');
        expect(source).toContain('var sizeKey = Math.round(w * 10) + \':\' + Math.round(h * 10);');
    });
});
