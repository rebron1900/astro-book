/**
 * 文章右侧栏初始化：
 * 1. 阅读进度（V2 · 一笔画钨丝接通）：随页面滚动更新百分比、曲折钨丝热电流、
 *    爬行火花前沿与右端 #04 灯泡点亮状态（兼容桌面右栏 + 移动端抽屉双实例）；
 * 2. 原有目录高亮：用 IntersectionObserver 监听标题进入视口，高亮对应目录链接及其祖先 <li>。
 * ClientRouter 换页时在 astro:before-swap 与下次 initToc 前清理监听，避免重复绑定。
 */
export const FILAMENT_SPEC = {
    xStart: 5,
    xEnd: 198,
    y: 13,
    waves: 18,
    amp: 5.2
} as const;

export function clamp01(v: number): number {
    return Math.max(0, Math.min(1, v));
}

export function buildFilamentPath(
    xStart: number = FILAMENT_SPEC.xStart,
    xEnd: number = FILAMENT_SPEC.xEnd,
    y: number = FILAMENT_SPEC.y,
    waves: number = FILAMENT_SPEC.waves,
    amp: number = FILAMENT_SPEC.amp
): string {
    const step = (xEnd - xStart) / waves;
    let d = `M ${xStart.toFixed(1)} ${y.toFixed(1)}`;
    for (let i = 0; i < waves; i++) {
        const cx = xStart + step * (i + 0.5);
        const cy = y + (i % 2 === 0 ? -amp : amp);
        const ex = xStart + step * (i + 1);
        d += ` Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${y.toFixed(1)}`;
    }
    return d;
}

export function evaluateFilamentPoint(k: number): { x: number; y: number } {
    const clamped = clamp01(k);
    const { xStart, xEnd, y, waves, amp } = FILAMENT_SPEC;
    const step = (xEnd - xStart) / waves;
    const scaled = clamped * waves;
    const idx = Math.min(waves - 1, Math.floor(scaled));
    const t = clamped >= 1 ? 1 : scaled - idx;
    const x0 = xStart + step * idx;
    const cx = xStart + step * (idx + 0.5);
    const x1 = xStart + step * (idx + 1);
    const cy = y + (idx % 2 === 0 ? -amp : amp);
    const mt = 1 - t;
    return {
        x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
        y: mt * mt * y + 2 * mt * t * cy + t * t * y
    };
}

export interface BulbLightState {
    preHeat: number;
    ignite: number;
    bulbK: number;
    raysOpacity: number;
    isZero: boolean;
    isFull: boolean;
    sparkActive: boolean;
}

export function computeBulbLight(pct: number): BulbLightState {
    const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
    const preHeat = clamp01((p - 60) / 40) * 0.3;
    const ignite = clamp01((p - 90) / 10);
    const bulbK = Math.max(preHeat, ignite * ignite * 0.3 + ignite * 0.7);
    const raysOpacity = clamp01((p - 92) / 8);
    return {
        preHeat,
        ignite,
        bulbK,
        raysOpacity,
        isZero: p <= 0.4,
        isFull: p >= 99.5,
        sparkActive: p > 0.4 && p < 99.2
    };
}

export interface V2ProgressInstance {
    wrap: HTMLElement;
    hotPath: SVGPathElement | null;
    spark: SVGCircleElement | null;
    sparkHalo: SVGCircleElement | null;
    rays: SVGGElement | null;
    haloSvg: SVGCircleElement | null;
    glass: SVGPathElement | null;
    fil: SVGPathElement | null;
    base: SVGPathElement | null;
    cachedLen: number;
}

export function createV2ProgressInstance(wrap: HTMLElement): V2ProgressInstance {
    return {
        wrap,
        hotPath: wrap.querySelector<SVGPathElement>('.v2-hot-path'),
        spark: wrap.querySelector<SVGCircleElement>('.v2-spark'),
        sparkHalo: wrap.querySelector<SVGCircleElement>('.v2-spark-halo'),
        rays: wrap.querySelector<SVGGElement>('.v2-rays'),
        haloSvg: wrap.querySelector<SVGCircleElement>('.v2-halo-svg'),
        glass: wrap.querySelector<SVGPathElement>('.b-glass'),
        fil: wrap.querySelector<SVGPathElement>('.b-fil'),
        base: wrap.querySelector<SVGPathElement>('.b-base'),
        cachedLen: 0
    };
}

function resolveSparkPoint(inst: V2ProgressInstance, k: number): { x: number; y: number } {
    const clamped = clamp01(k);
    const hot = inst.hotPath;
    if (hot && typeof hot.getTotalLength === 'function' && typeof hot.getPointAtLength === 'function') {
        try {
            if (inst.cachedLen <= 0) {
                const measured = hot.getTotalLength();
                if (Number.isFinite(measured) && measured > 0) {
                    inst.cachedLen = measured;
                }
            }
            if (inst.cachedLen > 0) {
                const pt = hot.getPointAtLength(Math.min(inst.cachedLen, Math.max(0, inst.cachedLen * clamped)));
                if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
                    return { x: pt.x, y: pt.y };
                }
            }
        } catch {
            // 隐藏容器（如 display: none 的移动端抽屉）下部分引擎可能抛异常，回退解析曲线坐标
        }
    }
    return evaluateFilamentPoint(clamped);
}

export function renderV2Progress(inst: V2ProgressInstance, pct: number): BulbLightState {
    const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
    const k = p / 100;
    const state = computeBulbLight(p);

    if (inst.hotPath) {
        // 使用 pathLength="100" 驱动 dashoffset，在 display: none 的隐藏抽屉里也能精确保持进度
        inst.hotPath.style.strokeDashoffset = p <= 0 ? '100.5' : (100 - p).toFixed(2);
        inst.hotPath.style.opacity = p <= 0 ? '0' : '1';
    }

    const pt = resolveSparkPoint(inst, k);
    const cx = pt.x.toFixed(2);
    const cy = pt.y.toFixed(2);
    if (inst.spark) {
        inst.spark.setAttribute('cx', cx);
        inst.spark.setAttribute('cy', cy);
        inst.spark.style.opacity = state.sparkActive ? '1' : '0';
    }
    if (inst.sparkHalo) {
        inst.sparkHalo.setAttribute('cx', cx);
        inst.sparkHalo.setAttribute('cy', cy);
        inst.sparkHalo.style.opacity = state.sparkActive ? '0.62' : '0';
    }

    inst.wrap.classList.toggle('is-zero', state.isZero);
    inst.wrap.classList.toggle('is-full', state.isFull);
    inst.wrap.classList.toggle('is-spark-active', state.sparkActive);

    if (inst.rays) {
        inst.rays.style.opacity = state.raysOpacity.toFixed(3);
    }

    if (inst.haloSvg) {
        // 用 CSS 变量乘以主题的 --glow-mult：既避免滚动期 getComputedStyle 回流，又在切主题时即时生效
        inst.haloSvg.style.setProperty('--v2-halo-base', (state.bulbK * 0.24).toFixed(4));
    }

    const { glass, fil, base } = inst;
    const bulbK = state.bulbK;
    if (glass) {
        if (bulbK <= 0.02) {
            glass.setAttribute('fill', 'transparent');
            glass.removeAttribute('fill-opacity');
            glass.setAttribute('stroke', 'var(--lamp-line)');
        } else {
            glass.setAttribute('fill', bulbK > 0.85 ? 'var(--glass-tint-hi)' : 'var(--glass-tint)');
            glass.setAttribute('fill-opacity', Math.min(1, 0.25 + bulbK * 0.85).toFixed(3));
            glass.setAttribute(
                'stroke',
                `color-mix(in srgb, var(--lamp-accent) ${Math.round(clamp01(bulbK * 1.15) * 100)}%, var(--lamp-line))`
            );
        }
    }

    if (fil) {
        if (bulbK <= 0.05) {
            fil.setAttribute('stroke', 'var(--lamp-line)');
            fil.setAttribute('stroke-width', '1.1');
        } else if (bulbK < 0.7) {
            fil.setAttribute(
                'stroke',
                `color-mix(in srgb, var(--lamp-hot) ${Math.round(clamp01(bulbK * 1.3) * 100)}%, var(--lamp-line))`
            );
            fil.setAttribute('stroke-width', (1.1 + bulbK * 0.35).toFixed(2));
        } else {
            fil.setAttribute(
                'stroke',
                `color-mix(in srgb, var(--lamp-core) ${Math.round((bulbK - 0.55) * 85)}%, var(--lamp-accent))`
            );
            fil.setAttribute('stroke-width', (1.35 + (bulbK - 0.7) * 0.4).toFixed(2));
        }
    }

    if (base) {
        base.setAttribute(
            'stroke',
            bulbK > 0.15
                ? `color-mix(in srgb, var(--bulb-socket) ${Math.round(55 + bulbK * 35)}%, var(--lamp-line))`
                : 'var(--lamp-line)'
        );
    }

    return state;
}

let activeObserver: IntersectionObserver | null = null;
let activeCleanup: (() => void) | null = null;
let swapBound = false;

function teardown() {
    activeObserver?.disconnect();
    activeObserver = null;
    activeCleanup?.();
    activeCleanup = null;
}

export default function initToc() {
    teardown();

    if (!swapBound && typeof document !== 'undefined') {
        document.addEventListener('astro:before-swap', teardown);
        swapBound = true;
    }

    const root = document.documentElement;
    const pctNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-toc-progress-pct]'));
    const trackNodes = Array.from(document.querySelectorAll<HTMLElement>('[data-toc-progress-track]'));
    const v2Instances = Array.from(document.querySelectorAll<HTMLElement>('[data-toc-progress-v2]')).map(
        createV2ProgressInstance
    );
    const hasProgress = pctNodes.length > 0 || trackNodes.length > 0 || v2Instances.length > 0;
    const tocControl = document.getElementById('toc-control');

    let raf = 0;
    let listening = false;

    function updateProgress() {
        raf = 0;
        const scrollTop = window.scrollY || root.scrollTop || 0;
        const max = Math.max(1, root.scrollHeight - window.innerHeight);
        const rawPct = Math.min(100, Math.max(0, (scrollTop / max) * 100));
        const roundedPct = Math.round(rawPct);
        const label = `${roundedPct}%`;
        pctNodes.forEach((el) => (el.textContent = label));
        trackNodes.forEach((el) => el.setAttribute('aria-valuenow', String(roundedPct)));
        v2Instances.forEach((inst) => renderV2Progress(inst, rawPct));
    }

    function scheduleProgress() {
        if (raf) return;
        raf = requestAnimationFrame(updateProgress);
    }

    if (hasProgress) {
        window.addEventListener('scroll', scheduleProgress, { passive: true });
        window.addEventListener('resize', scheduleProgress);
        tocControl?.addEventListener('change', scheduleProgress);
        listening = true;
        updateProgress();
    }

    activeCleanup = () => {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (!listening) return;
        listening = false;
        window.removeEventListener('scroll', scheduleProgress);
        window.removeEventListener('resize', scheduleProgress);
        tocControl?.removeEventListener('change', scheduleProgress);
    };

    const offset = 80;
    // 桌面右栏 + 移动端抽屉里各有一份目录，两份都要跟着正文高亮
    const links = document.querySelectorAll<HTMLAnchorElement>('.book-toc-content a, .book-header aside a');
    if (!links.length) return;

    const byHeading = new Map<HTMLElement, HTMLAnchorElement[]>();
    links.forEach((a) => {
        const id = a.getAttribute('href')?.slice(1) ?? '';
        const el = id ? document.getElementById(id) : null;
        if (!el) return;
        const group = byHeading.get(el) ?? [];
        group.push(a);
        byHeading.set(el, group);
    });
    if (!byHeading.size) return;

    /* 一次性清空所有高亮 */
    function clearAllActive() {
        links.forEach((a) => {
            a.classList.remove('active');
            a.closest('li')?.classList.remove('active');
        });
    }

    const io = (activeObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach((en) => {
                const matched = byHeading.get(en.target as HTMLElement);
                if (!matched) return;

                if (en.isIntersecting) {
                    clearAllActive();
                    matched.forEach((link) => {
                        link.classList.add('active');
                        let li = link.closest('li');
                        while (li) {
                            li.classList.add('active');
                            li = li.parentElement?.closest('li') ?? null;
                        }
                    });
                }
            });
        },
        {
            rootMargin: `-${offset}px 0px -60% 0px`
        }
    ));

    byHeading.forEach((_links, el) => io.observe(el));
}
