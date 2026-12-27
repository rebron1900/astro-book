/**
 * 按钮 / Tab / 筛选器积雪生成与观察调度（只沿真实圆角之间的直线段，两端平滑收薄到 0）。
 *
 * 几何思路参考 MIT 开源项目 wojciehm/snow-drift 与 wwylon/snow-and-icicles
 * （许可证见 public/seasonal/christmas/LICENSE-snow-drift.txt 与 LICENSE-snow-and-icicles.txt）。
 */
import { isChristmas } from './shared';

const CAP_SELECTOR =
    '.filter-chip, .timeline-load-more, .tside-vtabs, .act-tabs-head, .bk-tabs, .bk-pill, a.book-btn, .kg-btn';

const CAP_CLASS_RE = /^(filter-chip|timeline-load-more|tside-vtabs|act-tabs-head|bk-tabs|bk-pill|book-btn|kg-btn)$/;

interface CornerRadii {
    rL: number;
    rR: number;
}

interface CapWriteItem {
    el: HTMLElement;
    w: number;
    rad: CornerRadii;
    dimKey: string;
    seed: number;
}

function f2(n: number): number {
    return Math.round(n * 100) / 100;
}

// FNV-1a 稳定哈希：同一个按钮（按 href 或标签文本 + 角色类识别）每次算出同一份雪形
function hashString(str: string): number {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function mulberry32(a: number): () => number {
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// CSS 圆角重叠缩放规则：如胶囊按钮 border-radius:999px，实际角弧半径为 min(w,h)/2。
function topCornerRadii(cs: CSSStyleDeclaration, w: number, h: number): CornerRadii {
    const toPx = (raw: string): number => {
        const text = raw || '0';
        const parts = text.trim().split(/\s+/);
        const v = parseFloat(parts[0]) || 0;
        return text.includes('%') ? (v / 100) * w : v;
    };
    const rtl = toPx(cs.borderTopLeftRadius);
    const rtr = toPx(cs.borderTopRightRadius);
    const rbl = toPx(cs.borderBottomLeftRadius);
    const f = Math.min(1, w / Math.max(1e-6, rtl + rtr), h / Math.max(1e-6, rtl + rbl));
    return {
        rL: Math.max(0, Math.min(w / 2, rtl * f)),
        rR: Math.max(0, Math.min(w / 2, rtr * f))
    };
}

// 对齐 snow-ridge.svg：Catmull-Rom -> Bezier 平滑连接圆润雪丘，首尾水平切线自然收薄到 0
function ridgeTopBezier(pts: Array<[number, number]>): string {
    let d = `M${f2(pts[0][0])} ${f2(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p0: [number, number] = i > 0 ? pts[i - 1] : [p1[0] - (p2[0] - p1[0]), p1[1]];
        const p3: [number, number] = i + 2 < pts.length ? pts[i + 2] : [p2[0] + (p2[0] - p1[0]), p2[1]];
        const dx = p2[0] - p1[0];
        let c1x = p1[0] + (p2[0] - p0[0]) / 6;
        let c1y = p1[1] + (p2[1] - p0[1]) / 6;
        let c2x = p2[0] - (p3[0] - p1[0]) / 6;
        let c2y = p2[1] - (p3[1] - p1[1]) / 6;
        if (i === 0) {
            c1y = p1[1];
            c1x = p1[0] + dx * 0.36;
        }
        if (i === pts.length - 2) {
            c2y = p2[1];
            c2x = p2[0] - dx * 0.36;
        }
        const lo = Math.min(p1[1], p2[1]) - Math.abs(p2[1] - p1[1]) * 0.25 - 0.6;
        const hi = Math.max(p1[1], p2[1]) + Math.abs(p2[1] - p1[1]) * 0.25 + 0.6;
        c1y = Math.max(lo, Math.min(hi, c1y));
        c2y = Math.max(lo, Math.min(hi, c2y));
        c1x = Math.max(p1[0], Math.min(p2[0], c1x));
        c2x = Math.max(p1[0], Math.min(p2[0], c2x));
        d += `C${f2(c1x)} ${f2(c1y)} ${f2(c2x)} ${f2(c2y)} ${f2(p2[0])} ${f2(p2[1])}`;
    }
    return d;
}

function makeMoundPoints(
    xL: number,
    xR: number,
    baseY: number,
    maxH: number,
    rand: () => number,
    minRatio = 0.38,
    spacing = 15
): Array<[number, number]> {
    const sw = xR - xL;
    const pts: Array<[number, number]> = [[xL, baseY]];
    let x = xL + Math.min(sw * 0.22, 5.5 + rand() * 3);
    const endReserve = Math.min(sw * 0.2, 5 + rand() * 3.5);
    let prevH = 0;
    while (x < xR - endReserve) {
        const u = prevH > maxH * 0.78 ? minRatio + rand() * 0.22 : 0.62 + rand() * 0.38;
        const h = maxH * u;
        pts.push([x, baseY - h]);
        prevH = h;
        x += spacing * (0.8 + rand() * 0.42);
    }
    pts.push([xR, baseY]);
    return pts;
}

function buildCapDataUri(w: number, rL: number, rR: number, seed: number): string {
    const xL = rL;
    const xR = w - rR;
    const sw = xR - xL;
    if (sw < 14) return '';
    const rand = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    const baseY = 12;
    const svgH = 23;

    const maxH =
        sw < 50
            ? 4.8 + rand() * 1.1
            : sw < 90
              ? 5.8 + rand() * 1.5
              : sw < 150
                ? 6.8 + rand() * 1.6
                : 7.8 + rand() * 1.9;
    const minRatio = sw < 50 ? 0.46 : 0.36;
    const spacing = sw < 50 ? 9.5 : sw < 90 ? 11.5 : 14;
    const pts = makeMoundPoints(xL, xR, baseY, maxH, rand, minRatio, spacing);
    const topD = ridgeTopBezier(pts);

    const items: Array<{ x: number; depth: number; halfW: number; kind: 'ice' | 'melt' }> = [];
    let ux = xL + 3.5 + rand() * 4;
    while (ux < xR - 3.5) {
        if (rand() < 0.38) {
            const depth = sw < 50 ? 3.4 + rand() * 2.2 : sw < 90 ? 3.8 + rand() * 2.8 : 4.2 + rand() * 3.8;
            const halfW = 2.5 + rand() * 1.3;
            items.push({ x: ux, depth, halfW, kind: 'ice' });
            ux += halfW * 2 + 5 + rand() * 6;
        } else {
            const depth = 1.7 + rand() * 1.5;
            const halfW = 3.2 + rand() * 2.4;
            items.push({ x: ux, depth, halfW, kind: 'melt' });
            ux += halfW * 2 + 2.5 + rand() * 4;
        }
    }

    const lipY = baseY + 1.05;
    let botD = `L${f2(xR)} ${f2(baseY)}L${f2(Math.max(xL, xR - 0.5))} ${f2(lipY)}`;
    let curX = xR - 0.5;
    for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        const rx = Math.min(curX - 0.35, it.x + it.halfW);
        const lx = Math.max(xL + 0.5, it.x - it.halfW);
        if (rx <= lx + 0.3 || lx <= xL + 0.4) continue;
        const mid = (rx + lx) / 2;
        const tipY = baseY + it.depth;
        botD += `L${f2(rx)} ${f2(lipY)}`;
        if (it.kind === 'ice') {
            botD += `C${f2(rx - (rx - mid) * 0.32)} ${f2(lipY + 0.35)} ${f2(mid + (rx - mid) * 0.42)} ${f2(tipY - 2.3)} ${f2(mid)} ${f2(tipY)}`;
            botD += `C${f2(mid - (mid - lx) * 0.42)} ${f2(tipY - 2.3)} ${f2(lx + (mid - lx) * 0.32)} ${f2(lipY + 0.35)} ${f2(lx)} ${f2(lipY)}`;
        } else {
            botD += `C${f2(rx - (rx - lx) * 0.16)} ${f2(tipY)} ${f2(lx + (rx - lx) * 0.16)} ${f2(tipY)} ${f2(lx)} ${f2(lipY)}`;
        }
        curX = lx;
    }
    botD += `L${f2(xL)} ${f2(baseY)}Z`;

    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f2(w)} ${svgH}" preserveAspectRatio="none">` +
        '<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#ffffff"/><stop offset="0.55" stop-color="#f7fcfe"/><stop offset="1" stop-color="#d9eaf2"/>' +
        '</linearGradient></defs>' +
        `<path d="${topD}${botD}" fill="url(#sg)"/>` +
        '</svg>';
    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}

function capIdentity(el: HTMLElement): string {
    const tag = el.tagName.toLowerCase();
    const cls = (el.getAttribute('class') || '')
        .split(/\s+/)
        .filter((c) => CAP_CLASS_RE.test(c))
        .join(',');
    let href = el.getAttribute('href') || '';
    if (href) {
        try {
            href = new URL(href, window.location.origin).pathname;
        } catch {
            // 非法相对 href 保留原值参与稳定哈希
        }
    }
    const label = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    return `${tag}|${cls}|${href || label}`;
}

function stripCapStyle(el: HTMLElement): void {
    el.style.removeProperty('--sx-cap-img');
    el.style.removeProperty('--sx-cap-top');
    el.style.removeProperty('--sx-cap-h');
    el.style.removeProperty('--sx-cap-left');
    el.style.removeProperty('--sx-cap-right');
    el.style.removeProperty('--sx-cap-w');
    el.style.removeProperty('--sx-cap-flip');
    delete el.dataset.sxCapDim;
    delete el.dataset.sxCapReady;
}

export interface SnowCapsController {
    activate(): void;
    deactivate(): void;
    onAfterSwap(): void;
    onPageLoad(): void;
}

export function createSnowCapsController(): SnowCapsController {
    const capSvgCache = new Map<string, string>();
    let capWidthCache = new WeakMap<Element, string>();
    const capObserved = new Set<HTMLElement>();
    const capPending = new Map<HTMLElement, boolean>();
    let capRaf = 0;
    let capAttrTimer = 0;
    let capScanTimer = 0;
    let capLateTimer = 0;
    let active = false;
    let fontsHooked = false;

    function unobserveCap(el: HTMLElement | null): void {
        if (!el) return;
        capResizeObserver.unobserve(el);
        capObserved.delete(el);
        capPending.delete(el);
    }

    const capResizeObserver = new ResizeObserver((entries) => {
        if (!isChristmas()) return;
        for (const entry of entries) {
            const target = entry.target as HTMLElement;
            if (!target || !target.isConnected) {
                unobserveCap(target);
                continue;
            }
            // contentRect 仅作变更信号；雪 SVG 的 w/h 仍用 border-box getBoundingClientRect
            capPending.set(target, true);
        }
        scheduleCapProcess();
    });

    function scheduleCapProcess(): void {
        if (capRaf || !isChristmas()) return;
        capRaf = window.requestAnimationFrame(processCapQueue);
    }

    function enqueueCapElement(el: HTMLElement, hasHint: boolean): void {
        if (!isChristmas()) return;
        if (!capObserved.has(el)) {
            capObserved.add(el);
            capResizeObserver.observe(el);
        }
        if (hasHint) capPending.set(el, true);
        else if (!capPending.has(el)) capPending.set(el, false);
    }

    function collectCaps(root: Document | Element, onlyUndecorated: boolean): void {
        if (!isChristmas() || !root) return;
        if (root === document) {
            const stale: HTMLElement[] = [];
            capObserved.forEach((item) => {
                if (!item.isConnected) stale.push(item);
            });
            for (const item of stale) unobserveCap(item);
        }
        const list: HTMLElement[] = [];
        if (root instanceof HTMLElement && root.matches(CAP_SELECTOR)) list.push(root);
        root.querySelectorAll<HTMLElement>(CAP_SELECTOR).forEach((el) => list.push(el));
        for (const el of list) {
            if (!el.isConnected) {
                unobserveCap(el);
                continue;
            }
            if (onlyUndecorated && el.dataset.sxCapReady === '1') continue;
            enqueueCapElement(el, false);
        }
        scheduleCapProcess();
    }

    function processCapQueue(): void {
        capRaf = 0;
        if (!isChristmas()) {
            capPending.clear();
            return;
        }
        const items = Array.from(capPending.keys());
        capPending.clear();

        // 阶段一：集中读 border-box 布局与圆角（避免读写穿插触发强制同步重排）
        const writes: CapWriteItem[] = [];
        for (const el of items) {
            if (!el || !el.isConnected) {
                unobserveCap(el);
                continue;
            }
            const rect = el.getBoundingClientRect();
            const w = rect.width;
            const h = rect.height;
            if (w < 20 || h < 10 || el.getClientRects().length === 0) continue;
            const sizeKey = Math.round(w * 10) + ':' + Math.round(h * 10);
            if (el.dataset.sxCapReady === '1' && capWidthCache.get(el) === sizeKey) continue;
            const cs = window.getComputedStyle(el);
            const rad = topCornerRadii(cs, w, h);
            const dimKey = `r2:${Math.round(w * 10)}:${Math.round(h * 10)}:${Math.round(rad.rL * 10)}:${Math.round(rad.rR * 10)}`;
            capWidthCache.set(el, sizeKey);
            if (el.dataset.sxCapReady === '1' && el.dataset.sxCapDim === dimKey) continue;
            writes.push({ el, w, rad, dimKey, seed: hashString(capIdentity(el)) });
        }

        // 阶段二：集中计算 SVG 并写入样式
        for (const it of writes) {
            const cacheKey = `${it.seed}|${it.dimKey}`;
            if (capSvgCache.size > 600) {
                const oldest = capSvgCache.keys().next();
                if (!oldest.done) capSvgCache.delete(oldest.value);
            }
            if (!capSvgCache.has(cacheKey)) {
                capSvgCache.set(cacheKey, buildCapDataUri(it.w, it.rad.rL, it.rad.rR, it.seed));
            }
            const uri = capSvgCache.get(cacheKey);
            it.el.style.setProperty('--sx-cap-img', uri || 'none');
            it.el.style.setProperty('--sx-cap-top', '-12px');
            it.el.style.setProperty('--sx-cap-h', '23px');
            it.el.style.removeProperty('--sx-cap-left');
            it.el.style.removeProperty('--sx-cap-right');
            it.el.style.removeProperty('--sx-cap-w');
            it.el.style.removeProperty('--sx-cap-flip');
            it.el.dataset.sxCapDim = it.dimKey;
            it.el.dataset.sxCapReady = '1';
        }
    }

    const capObserver = new MutationObserver((mutations) => {
        if (!isChristmas()) return;
        const addedRoots: Element[] = [];
        const attrTargets: Element[] = [];
        let hasRemoved = false;

        for (const m of mutations) {
            if (m.type === 'childList') {
                if (m.removedNodes.length) hasRemoved = true;
                m.addedNodes.forEach((node) => {
                    if (!(node instanceof Element)) return;
                    if (node.closest('.sx-layer, .sx-particle, .sx-confetti')) return;
                    if (!node.matches(CAP_SELECTOR) && !node.querySelector(CAP_SELECTOR)) return;
                    addedRoots.push(node);
                });
            } else if (m.type === 'attributes') {
                const target = m.target;
                if (!(target instanceof Element) || target.closest('.sx-layer, .sx-particle, .sx-confetti')) continue;
                if (target.matches(CAP_SELECTOR) || target.querySelector(CAP_SELECTOR)) attrTargets.push(target);
            }
        }

        if (hasRemoved && capObserved.size) {
            const staleCaps: HTMLElement[] = [];
            capObserved.forEach((item) => {
                if (!item.isConnected) staleCaps.push(item);
            });
            for (const item of staleCaps) unobserveCap(item);
        }
        for (const root of addedRoots) collectCaps(root, false);
        if (attrTargets.length) {
            window.clearTimeout(capAttrTimer);
            capAttrTimer = window.setTimeout(() => {
                if (!isChristmas()) return;
                for (const target of attrTargets) collectCaps(target, false);
            }, 60);
        }
    });

    const handleResize = (): void => {
        window.clearTimeout(capScanTimer);
        capScanTimer = window.setTimeout(() => {
            if (!isChristmas()) return;
            capWidthCache = new WeakMap();
            collectCaps(document, false);
        }, 120);
    };

    function activate(): void {
        if (!isChristmas()) return;
        if (!active) {
            active = true;
            capObserver.observe(document.documentElement, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'href']
            });
            window.addEventListener('resize', handleResize);
        }
        collectCaps(document, false);
        if (!fontsHooked && document.fonts?.ready) {
            fontsHooked = true;
            document.fonts.ready.then(() => {
                if (!isChristmas() || !active) return;
                capWidthCache = new WeakMap();
                collectCaps(document, false);
            });
        }
    }

    function deactivate(): void {
        active = false;
        capObserver.disconnect();
        capResizeObserver.disconnect();
        window.removeEventListener('resize', handleResize);
        if (capRaf) {
            window.cancelAnimationFrame(capRaf);
            capRaf = 0;
        }
        window.clearTimeout(capAttrTimer);
        window.clearTimeout(capScanTimer);
        window.clearTimeout(capLateTimer);
        capAttrTimer = 0;
        capScanTimer = 0;
        capLateTimer = 0;
        capPending.clear();
        capObserved.forEach((el) => stripCapStyle(el));
        capObserved.clear();
        document.querySelectorAll<HTMLElement>('[data-sx-cap-ready]').forEach((el) => stripCapStyle(el));
        capWidthCache = new WeakMap();
    }

    function onAfterSwap(): void {
        if (isChristmas() && active) collectCaps(document, true);
    }

    function onPageLoad(): void {
        if (!isChristmas() || !active) return;
        collectCaps(document, false);
        window.clearTimeout(capLateTimer);
        capLateTimer = window.setTimeout(() => {
            if (isChristmas() && active) collectCaps(document, true);
        }, 450);
    }

    return { activate, deactivate, onAfterSwap, onPageLoad };
}
