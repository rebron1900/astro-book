/**
 * 圣诞动画纯函数（无外部闭包依赖的自包含工厂）：
 * - 同一份实现同时被 vitest 单测、页面内联 <script>、Web Worker 使用（通过 .toString() 序列化注入）；
 * - 不依赖 DOM / window，Node 与浏览器/Worker 结果完全一致。
 */

export function sxChristmasMath() {
    function clamp01(x) {
        return x < 0 ? 0 : x > 1 ? 1 : x;
    }

    // CSS cubic-bezier(0.42, 0, 0.58, 1)（即关键字 ease-in-out）在给定 x 下的 y 值
    function easeInOut(x) {
        var target = clamp01(Number(x) || 0);
        if (target <= 0) return 0;
        if (target >= 1) return 1;
        var x1 = 0.42, y1 = 0, x2 = 0.58, y2 = 1;
        function cx(t) {
            var m = 1 - t;
            return 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t;
        }
        function cy(t) {
            var m = 1 - t;
            return 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t;
        }
        function dx(t) {
            var m = 1 - t;
            return 3 * m * m * x1 + 6 * m * t * (x2 - x1) + 3 * t * t * (1 - x2);
        }
        // 二分 + 牛顿迭代，精度远高于关键帧插值误差
        var lo = 0, hi = 1;
        var t = target;
        for (var i = 0; i < 24; i++) {
            var val = cx(t) - target;
            if (Math.abs(val) < 1e-7) break;
            if (val > 0) hi = t;
            else lo = t;
            var slope = dx(t);
            var next = slope > 1e-6 ? t - val / slope : (lo + hi) / 2;
            if (next <= lo || next >= hi) next = (lo + hi) / 2;
            t = next;
        }
        return cy(t);
    }

    /**
     * 原版雪橇 bob：
     *   animation: sx-sleigh-float 1.6s ease-in-out infinite alternate;
     *   from { translate3d(0, -2px, 0) rotate(-1.2deg) }
     *   to   { translate3d(0,  3px, 0) rotate( 1.4deg) }
     * alternate 一去一回完整周期 = 3.2s（0..1.6s 去程 -2→3 / -1.2→1.4，1.6..3.2s 回程）。
     * bob 元素在 .sx-sleigh-flip（RTL 时 scaleX(-1)）内部：
     *   - 屏幕上下位移在镜像后不变（dy = bobY）；
     *   - 屏幕空间俯仰角在镜像后反号（rotDeg = ltr ? bobDeg : -bobDeg）。
     */
    function sleighBobScreen(elapsedSec, ltr) {
        var cycle = Number(elapsedSec) % 3.2;
        if (cycle < 0) cycle += 3.2;
        var u = cycle <= 1.6 ? cycle / 1.6 : (3.2 - cycle) / 1.6;
        var e = easeInOut(u);
        var bobY = -2 + 5 * e;
        var bobDeg = -1.2 + 2.6 * e;
        return {
            dy: bobY,
            bobY: bobY,
            bobDeg: bobDeg,
            rotDeg: ltr ? bobDeg : -bobDeg
        };
    }

    // 原版灯泡闪烁：animation: sx-light-twinkle dur ease-in-out delay infinite（非 alternate，0%→50%→100%）
    // 0%,100% 为暗相（k=0），50% 为亮相（k=1）；CSS 缓动在每个 keyframe 区间分别生效。
    function twinkleK(nowSec, dur, delay) {
        var d = Number(dur) > 0 ? Number(dur) : 3;
        var t = (Number(nowSec) - (Number(delay) || 0)) % d;
        if (t < 0) t += d;
        var u = t / d;
        return u < 0.5 ? easeInOut(u * 2) : 1 - easeInOut((u - 0.5) * 2);
    }

    // 第一类零阶修正 Bessel 函数 I0（Abramowitz & Stegun 近似，误差 < 1e-7）
    function besselI0(x) {
        var ax = Math.abs(x);
        if (ax < 3.75) {
            var y = (x / 3.75) * (x / 3.75);
            return 1.0 + y * (3.5156229 + y * (3.0899424 + y * (1.2067492 + y * (0.2659732 + y * (0.0360768 + y * 0.0045813)))));
        }
        var yy = 3.75 / ax;
        return (Math.exp(ax) / Math.sqrt(ax)) * (0.39894228 + yy * (0.01328592 + yy * (0.00225319 + yy * (-0.00157565 + yy * (0.00916281 + yy * (-0.02057706 + yy * (0.02635537 + yy * (-0.01647633 + yy * 0.00392377))))))));
    }

    /**
     * CSS box-shadow: 0 0 blur S currentColor 的圆盘高斯模糊轮廓：
     * 半径 r 的圆盘扩散 S 后为半径 outerRadius = r + S 的圆盘，CSS 模糊半径 B 对应高斯标准差 sigma = B/2。
     * 返回离圆心 rho（CSS px）处阴影自身的 alpha（不含灯泡 opacity，opacity 由调用方乘上）。
     */
    function blurredDiscAlpha(rho, outerRadius, sigma) {
        var r0 = Number(rho) || 0;
        var R = Number(outerRadius) || 0;
        var sig = Number(sigma) || 0;
        if (sig <= 0.01) return r0 <= R ? 1 : 0;
        var s2 = sig * sig;
        var steps = 64;
        var h = R / steps;
        var sum = 0;
        for (var i = 0; i <= steps; i++) {
            var rp = i * h;
            var weight = (i === 0 || i === steps) ? 1 : (i % 2 === 1 ? 4 : 2);
            // exp(-(r0-rp)^2/2s^2) * (I0(z) * e^-z)，防大参数溢出且数值稳定
            var z = (r0 * rp) / s2;
            var gauss = Math.exp(-((r0 - rp) * (r0 - rp)) / (2 * s2));
            var scaledBess = z < 50 ? besselI0(z) * Math.exp(-z) : 0.3989422804 * (1 + 1 / (8 * z));
            sum += weight * rp * gauss * scaledBess;
        }
        var val = (sum * (h / 3)) / s2;
        if (val < 0) return 0;
        if (val > 1) return 1;
        return val;
    }

    return {
        easeInOut: easeInOut,
        sleighBobScreen: sleighBobScreen,
        twinkleK: twinkleK,
        blurredDiscAlpha: blurredDiscAlpha
    };
}
