/**
 * 文章右侧栏初始化：
 * 1. 阅读进度（V2 · 一笔画钨丝接通）：随页面滚动更新百分比、曲折钨丝热电流、
 *    爬行火花前沿与右端 #04 灯泡点亮状态（兼容桌面右栏 + 移动端抽屉双实例）；
 * 2. 书目边栏 TOC：按滚动位置高亮当前标题与所属章，同步桌面右栏 + 移动端抽屉双实例、
 *    流动竖游标与「聚焦当前章」状态，滚动到底部时高亮末项。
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
let activeCleanup: (() => void) | null = null;
let swapBound = false;

function teardown() {
    activeCleanup?.();
    activeCleanup = null;
}

interface TocRoot {
    root: HTMLElement;
    rail: HTMLElement | null;
    thumb: HTMLElement | null;
    links: HTMLAnchorElement[];
    focusBtn: HTMLButtonElement | null;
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

    const cleanups: Array<() => void> = [];
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    let progressRaf = 0;

    function updateProgress() {
        progressRaf = 0;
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
        if (progressRaf) return;
        progressRaf = requestAnimationFrame(updateProgress);
    }

    if (hasProgress) {
        window.addEventListener('scroll', scheduleProgress, { passive: true });
        window.addEventListener('resize', scheduleProgress);
        tocControl?.addEventListener('change', scheduleProgress);
        cleanups.push(() => {
            if (progressRaf) cancelAnimationFrame(progressRaf);
            progressRaf = 0;
            window.removeEventListener('scroll', scheduleProgress);
            window.removeEventListener('resize', scheduleProgress);
            tocControl?.removeEventListener('change', scheduleProgress);
        });
        updateProgress();
    }

    /* ------------------------------------------------------------------
     * 书目边栏 TOC（桌面右栏 + 移动端抽屉双实例同步）
     * ------------------------------------------------------------------ */
    const tocRoots: TocRoot[] = Array.from(document.querySelectorAll<HTMLElement>('.toc-cat')).map((el) => ({
        root: el,
        rail: el.querySelector<HTMLElement>('.toc-cat-rail-wrap'),
        thumb: el.querySelector<HTMLElement>('.toc-cat-thumb'),
        links: Array.from(el.querySelectorAll<HTMLAnchorElement>('a.toc-cat-link')),
        focusBtn: el.querySelector<HTMLButtonElement>('[data-toc-focus]')
    }));

    if (!tocRoots.length) {
        activeCleanup = () => cleanups.forEach((fn) => fn());
        return;
    }

    // 以链接最多的实例作为标题顺序来源（桌面 / 移动端结构一致）
    const primary = tocRoots.reduce((best, cur) => (cur.links.length > best.links.length ? cur : best), tocRoots[0]);
    const entries: Array<{ id: string; el: HTMLElement }> = [];
    const seen = new Set<string>();
    primary.links.forEach((a) => {
        const id = a.getAttribute('href')?.slice(1) ?? '';
        if (!id || seen.has(id)) return;
        const el = document.getElementById(id);
        if (!el) return;
        seen.add(id);
        entries.push({ id, el });
    });

    let activeId: string | null = null;
    let focused = false;
    let tocRaf = 0;

    function placeThumb(tr: TocRoot, activeLink: HTMLAnchorElement) {
        if (!tr.rail || !tr.thumb) return;
        const railRect = tr.rail.getBoundingClientRect();
        const linkRect = activeLink.getBoundingClientRect();
        // 隐藏的抽屉（display:none / 未展开）尺寸为 0，等展开后再算
        if (railRect.height <= 0 || linkRect.height <= 0) return;
        const height = Math.max(14, Math.min(30, linkRect.height - 2));
        const top = linkRect.top - railRect.top + (linkRect.height - height) / 2;
        tr.thumb.style.height = `${height}px`;
        tr.thumb.style.transform = `translateY(${Math.max(0, top)}px)`;
        tr.thumb.classList.add('is-ready');
    }

    function applyActive(id: string | null, force = false) {
        if (!id || (!force && id === activeId)) return;
        activeId = id;

        tocRoots.forEach((tr) => {
            let activeLink: HTMLAnchorElement | null = null;
            tr.links.forEach((a) => {
                const match = (a.getAttribute('href')?.slice(1) ?? '') === id;
                a.classList.toggle('active', match);
                if (match) activeLink = a;
            });
            tr.root.querySelectorAll<HTMLElement>('.toc-cat-group').forEach((group) => {
                group.classList.toggle('is-branch-active', Boolean(group.querySelector('a.toc-cat-link.active')));
            });
            if (activeLink) placeThumb(tr, activeLink);
        });
    }

    function applyFocus() {
        tocRoots.forEach((tr) => {
            tr.root.classList.toggle('is-focused', focused);
            const btn = tr.focusBtn;
            if (!btn) return;
            const label = focused ? '聚焦中 · 点此展开全部' : '聚焦当前章';
            btn.classList.toggle('is-on', focused);
            btn.setAttribute('aria-pressed', String(focused));
            btn.setAttribute('aria-label', label);
            btn.setAttribute('data-tip', label);
        });
    }

    function computeCurrentId(): string | null {
        if (!entries.length) return null;

        const scrollY = window.scrollY || root.scrollTop || 0;
        const viewport = window.innerHeight || root.clientHeight || 0;
        const docHeight = Math.max(root.scrollHeight, document.body?.scrollHeight ?? 0);
        const maxScroll = Math.max(0, docHeight - viewport);

        // 滚到页面底部：强制高亮最后一项
        if (maxScroll > 0 && scrollY >= maxScroll - 2) {
            return entries[entries.length - 1].id;
        }

        const offset = 80;
        let current = entries[0].id;
        for (const { id, el } of entries) {
            const top = el.getBoundingClientRect().top + scrollY;
            if (top <= scrollY + offset + 1) current = id;
            else break;
        }
        // 首屏（还没滚过任何标题）默认高亮首项
        return current;
    }

    function refreshActive(force = false) {
        tocRaf = 0;
        applyActive(computeCurrentId(), force);
    }

    function scheduleActive() {
        if (tocRaf) return;
        tocRaf = requestAnimationFrame(() => refreshActive(true));
    }

    function scheduleAfterTransition(delay = 300) {
        const timer = setTimeout(() => {
            refreshActive(true);
        }, delay);
        timers.push(timer);
    }

    // 聚焦按钮：桌面 / 移动端双实例同步同一份聚焦状态
    tocRoots.forEach((tr) => {
        const btn = tr.focusBtn;
        if (btn) {
            const onClick = () => {
                focused = !focused;
                applyFocus();
                refreshActive(true);
                scheduleAfterTransition();
            };
            btn.addEventListener('click', onClick);
            cleanups.push(() => btn.removeEventListener('click', onClick));
        }

        tr.links.forEach((a) => {
            const onClick = () => {
                const id = a.getAttribute('href')?.slice(1) ?? '';
                if (id) applyActive(id, true);
                // 点击跳转后滚动动画结束再校准一次
                scheduleAfterTransition();
            };
            a.addEventListener('click', onClick);
            cleanups.push(() => a.removeEventListener('click', onClick));
        });

        tr.root.querySelectorAll<HTMLElement>('.toc-cat-sublist').forEach((sub) => {
            const onEnd = (event: TransitionEvent) => {
                if (event.target !== sub || event.propertyName !== 'grid-template-rows') return;
                refreshActive(true);
            };
            sub.addEventListener('transitionend', onEnd);
            cleanups.push(() => sub.removeEventListener('transitionend', onEnd));
        });
    });

    const onSchedule = () => scheduleActive();
    window.addEventListener('scroll', onSchedule, { passive: true });
    window.addEventListener('resize', onSchedule);
    cleanups.push(() => {
        window.removeEventListener('scroll', onSchedule);
        window.removeEventListener('resize', onSchedule);
    });

    if (tocControl) {
        const onDrawerChange = () => {
            scheduleActive();
            scheduleAfterTransition(280);
            scheduleAfterTransition(420);
        };
        tocControl.addEventListener('change', onDrawerChange);
        cleanups.push(() => tocControl.removeEventListener('change', onDrawerChange));
    }

    applyFocus();
    refreshActive(true);
    scheduleAfterTransition(60);

    if (typeof document !== 'undefined' && document.fonts?.ready) {
        document.fonts.ready.then(() => scheduleActive()).catch(() => {});
    }

    activeCleanup = () => {
        cleanups.forEach((fn) => fn());
        timers.forEach((timer) => clearTimeout(timer));
        timers.length = 0;
        if (tocRaf) cancelAnimationFrame(tocRaf);
        tocRaf = 0;
    };
}
