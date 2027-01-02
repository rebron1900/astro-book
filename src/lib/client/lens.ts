/**
 * 液态玻璃「透镜」（lens）—— v4 双层映射放大透镜（底栏）+ 顶栏圆按钮/地图按钮按压折射。
 *
 * - 底部导航（方案 A · hybrid）：纯 CSS/GPU 双层结构（.bk-tab-base z:1 + .bk-lens > .bk-lens-track z:3），
 *   零 WebGL、零 <canvas>、零 elementsFromPoint、零滚动监听；按住/拖动时透镜上浮放大 1.24×，
 *   配合动态 mask-image 挖空实现零重影；主 Tab 切换走单调 cubic-bezier(0.22, 1, 0.36, 1) rAF 滑行，
 *   与 --lens-x / mask-image 严格帧同步且跨 astro:after-swap 不断档。
 * - data-bk-lite='on' 降级模式：关闭模糊与放大，退化为底层平面胶囊 + WAAPI 位移；起拖时取消非
 *   CSSTransition 的运行中 WAAPI 动画（防止动画压死拖动）。
 * - 顶栏圆按钮（.bk-btn）与地图小按钮：仅在非 iOS 的 Chromium/Blink 内核挂载 SVG 位移滤镜
 *   （通过 CSS 变量 --bk-bend + .is-lens-pressed 类应用，绝不写行内 backdrop-filter）。
 */

const BEND_STRENGTH = 9;
const LENS_MAG = 1.24;
const LENS_WIDE = 1.44;
const DRAG_START = 6;
const HOLD_LIFT_MS = 120;
const GLIDE_DURATION_MS = 300;

const reducedMotion = (): boolean =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const liteMode = (): boolean => document.documentElement.dataset.bkLite === 'on';

/**
 * 当前浏览器是否真能渲染 `backdrop-filter: url(#svg)`（含 feImage + feDisplacementMap）。
 * Safari（含 macOS/iOS）与 iOS 上所有浏览器（含 CriOS/EdgiOS）及 Firefox 一律退回纯 CSS 模糊。
 */
export function supportsSvgBackdropFilter(
    ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
    maxTouchPoints: number = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0
): boolean {
    if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return false;
    if (!CSS.supports('backdrop-filter', 'blur(2px)') || !CSS.supports('backdrop-filter', 'url(#bk-lens)')) return false;
    if (/Firefox\/|FxiOS\/|Android.*; wv\)/i.test(ua)) return false;
    if (/iP(hone|ad|od)/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) return false;
    if (/CriOS\/|EdgiOS\//i.test(ua)) return false;
    return /Chrome\/|Chromium\//.test(ua);
}

/** 求解 cubic-bezier(0.22, 1, 0.36, 1)（与全局 --ease-tab-glide 一致，严格单调、0 过冲、0 回拉）。 */
export function easeTabGlide(t: number): number {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const cx1 = 0.22;
    const cy1 = 1;
    const cx2 = 0.36;
    const cy2 = 1;
    const sampleX = (u: number) => 3 * (1 - u) * (1 - u) * u * cx1 + 3 * (1 - u) * u * u * cx2 + u * u * u;
    const sampleY = (u: number) => 3 * (1 - u) * (1 - u) * u * cy1 + 3 * (1 - u) * u * u * cy2 + u * u * u;
    let lo = 0;
    let hi = 1;
    let u = t;
    for (let i = 0; i < 12; i += 1) {
        u = (lo + hi) * 0.5;
        if (sampleX(u) < t) lo = u;
        else hi = u;
    }
    return sampleY(u);
}

/* ------------------------------------------------------------------ *
 * 位移图 + SVG 滤镜（仅用于顶栏圆按钮 / 分段 / 地图按钮的按压折射）
 * ------------------------------------------------------------------ */

const maps = new Map<string, { url: string; filter: string }>();

function paintDisplacement(width: number, height: number, radius: number): string {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width * density));
    canvas.height = Math.max(1, Math.ceil(height * density));
    const context = canvas.getContext('2d');
    if (!context) return '';
    const image = context.createImageData(canvas.width, canvas.height);
    const bezel = Math.max(5, Math.min(Math.min(width, height) * 0.16, 14));
    const halfW = width / 2;
    const halfH = height / 2;
    const innerW = Math.max(0, halfW - radius);
    const innerH = Math.max(0, halfH - radius);

    for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
            const px = ((x + 0.5) * width) / canvas.width - halfW;
            const py = ((y + 0.5) * height) / canvas.height - halfH;
            const qx = Math.abs(px) - innerW;
            const qy = Math.abs(py) - innerH;
            let distance: number;
            let nx = 0;
            let ny = 0;
            if (qx > 0 && qy > 0) {
                const length = Math.hypot(qx, qy) || 1;
                distance = length - radius;
                nx = (qx / length) * Math.sign(px || 1);
                ny = (qy / length) * Math.sign(py || 1);
            } else if (qx > qy) {
                distance = qx - radius;
                nx = Math.sign(px || 1);
            } else {
                distance = qy - radius;
                ny = Math.sign(py || 1);
            }
            let shift = 0;
            if (distance <= 0 && distance > -bezel) {
                const t = -distance / bezel;
                shift = Math.sin(t * Math.PI) * BEND_STRENGTH;
            }
            const i = (y * canvas.width + x) * 4;
            image.data[i] = Math.round(127.5 + nx * shift);
            image.data[i + 1] = Math.round(127.5 + ny * shift);
            image.data[i + 2] = 128;
            image.data[i + 3] = 255;
        }
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
}

let filterHost: SVGSVGElement | null = null;
let filterCount = 0;

function host(): SVGSVGElement {
    if (filterHost?.isConnected) return filterHost;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;inline-size:0;block-size:0;overflow:hidden;pointer-events:none';
    document.body.append(svg);
    filterHost = svg;
    return svg;
}

function lensFilter(width: number, height: number, radius: number): string | null {
    if (!supportsSvgBackdropFilter() || liteMode() || reducedMotion()) return null;
    const key = `${Math.round(width)}x${Math.round(height)}x${Math.round(radius)}`;
    const cached = maps.get(key);
    if (cached) return cached.filter;
    const url = paintDisplacement(width, height, radius);
    if (!url) return null;

    const id = `bk-lens-${(filterCount += 1)}`;
    const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
    filter.setAttribute('id', id);
    filter.setAttribute('x', '-20%');
    filter.setAttribute('y', '-20%');
    filter.setAttribute('width', '140%');
    filter.setAttribute('height', '140%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');

    const image = document.createElementNS('http://www.w3.org/2000/svg', 'feImage');
    image.setAttribute('href', url);
    image.setAttribute('x', '0');
    image.setAttribute('y', '0');
    image.setAttribute('width', String(width));
    image.setAttribute('height', String(height));
    image.setAttribute('preserveAspectRatio', 'none');
    image.setAttribute('result', 'map');

    const displace = document.createElementNS('http://www.w3.org/2000/svg', 'feDisplacementMap');
    displace.setAttribute('in', 'SourceGraphic');
    displace.setAttribute('in2', 'map');
    displace.setAttribute('scale', String(BEND_STRENGTH * 2));
    displace.setAttribute('xChannelSelector', 'R');
    displace.setAttribute('yChannelSelector', 'G');

    filter.append(image, displace);
    host().append(filter);
    const value = `url("#${id}")`;
    maps.set(key, { url, filter: value });
    return value;
}

/* ------------------------------------------------------------------ *
 * 底部导航：v4 双层映射放大透镜（纯 CSS/GPU transform + mask-image）
 * ------------------------------------------------------------------ */

export type TabLensController = {
    nav: HTMLElement;
    measure: () => void;
    glideTo: (index: number, options?: { snap?: boolean }) => void;
    cancelGlide: () => void;
    destroy: () => void;
};

/** 仅查询底栏真实交互层的 5 项，避免误扫 .bk-lens-track 克隆行。 */
export function getTabBaseItems(nav: HTMLElement): HTMLElement[] {
    return [...nav.querySelectorAll<HTMLElement>('.bk-tab-base > .bk-tab')];
}

function cancelLensAnimations(el: HTMLElement): void {
    if (typeof el.getAnimations !== 'function') return;
    for (const anim of el.getAnimations()) {
        const isCssTransition = typeof CSSTransition === 'function' ? anim instanceof CSSTransition : 'transitionProperty' in anim;
        if (isCssTransition) continue;
        anim.cancel();
    }
}

export function bindTabLens(nav: HTMLElement): TabLensController {
    const lens = nav.querySelector<HTMLElement>('.bk-lens');
    const items = getTabBaseItems(nav);
    if (!lens || items.length === 0) {
        return {
            nav,
            measure: () => {},
            glideTo: () => {},
            cancelGlide: () => {},
            destroy: () => {}
        };
    }

    let barW = 0;
    let pad = 4;
    let slotW = 0;
    const initialIdx = Number.parseInt(nav.dataset.bkIndex ?? nav.style.getPropertyValue('--bk-index'), 10);
    let pos = Number.isFinite(initialIdx) && initialIdx >= 0 ? Math.min(items.length - 1, initialIdx) : 0;
    let lifted = false;
    let gliding = false;
    let glideRaf = 0;
    let holdTimer: number | null = null;
    let suppressClick = false;
    let suppressTimer: number | null = null;
    let dispatchingSyntheticClick = false;

    type Gesture = {
        id: number;
        startX: number;
        startY: number;
        startIndex: number;
        previous: number;
        moved: boolean;
        anchor: HTMLElement;
    };
    let gesture: Gesture | null = null;

    const clearHoldTimer = () => {
        if (holdTimer !== null) {
            window.clearTimeout(holdTimer);
            holdTimer = null;
        }
    };

    const clearSuppressClick = () => {
        suppressClick = false;
        if (suppressTimer !== null) {
            window.clearTimeout(suppressTimer);
            suppressTimer = null;
        }
    };

    const applyLensVars = () => {
        if (slotW <= 0 || barW <= 0) return;
        const canMagnify = lifted && !liteMode() && !reducedMotion();
        const mag = canMagnify ? LENS_MAG : 1;
        const lensW = canMagnify ? slotW * LENS_WIDE : slotW;
        const centerX = pad + (pos + 0.5) * slotW;
        nav.style.setProperty('--bar-w', `${barW}px`);
        nav.style.setProperty('--lens-w', `${lensW}px`);
        nav.style.setProperty('--lens-x', `${centerX}px`);
        nav.style.setProperty('--lens-mag', String(mag));
        nav.dataset.lensPos = pos.toFixed(3);
        nav.classList.add('is-lens-ready');
    };

    const measure = () => {
        const rect = nav.getBoundingClientRect();
        const width = rect.width || nav.offsetWidth || 0;
        if (width <= 0) return;
        const style = getComputedStyle(nav);
        const parsedPad = parseFloat(style.paddingLeft);
        pad = Number.isFinite(parsedPad) && parsedPad >= 0 ? parsedPad : 4;
        barW = width;
        slotW = Math.max(0, (barW - pad * 2) / items.length);
        if (slotW <= 0) return;
        applyLensVars();
    };

    const cancelGlide = () => {
        if (glideRaf) {
            cancelAnimationFrame(glideRaf);
            glideRaf = 0;
        }
        if (gliding) {
            gliding = false;
            nav.classList.remove('is-gliding');
        }
    };

    const glideTo = (index: number, options: { snap?: boolean } = {}) => {
        if (index < 0 || index >= items.length) {
            cancelGlide();
            return;
        }
        const target = Math.max(0, Math.min(items.length - 1, index));
        // 降级模式交给 tabbar.ts 的 CSS / WAAPI 平面位移，这里只同步浮点位置
        if (liteMode()) {
            cancelGlide();
            pos = target;
            if (slotW > 0) applyLensVars();
            return;
        }
        if (options.snap || reducedMotion() || slotW <= 0 || Math.abs(target - pos) < 0.004) {
            cancelGlide();
            pos = target;
            if (slotW > 0) applyLensVars();
            return;
        }

        cancelGlide();
        cancelLensAnimations(lens);
        const from = pos;
        const dist = Math.abs(target - from);
        const duration = Math.max(120, Math.min(GLIDE_DURATION_MS, Math.round(GLIDE_DURATION_MS * Math.min(1, dist / 2 + 0.45))));
        const startAt = performance.now();
        gliding = true;
        nav.classList.add('is-gliding');

        const step = (now: number) => {
            const elapsed = Math.max(0, now - startAt);
            const t = Math.min(1, elapsed / duration);
            const eased = easeTabGlide(t);
            pos = from + (target - from) * eased;
            applyLensVars();
            if (t < 1 && gliding) {
                glideRaf = requestAnimationFrame(step);
            } else {
                glideRaf = 0;
                gliding = false;
                pos = target;
                nav.classList.remove('is-gliding');
                applyLensVars();
            }
        };
        glideRaf = requestAnimationFrame(step);
    };

    const posFromClientX = (clientX: number): number => {
        const box = nav.getBoundingClientRect();
        if (slotW <= 0) return pos;
        const raw = (clientX - box.left - pad) / slotW - 0.5;
        return Math.max(0, Math.min(items.length - 1, raw));
    };

    const setLifted = (value: boolean) => {
        lifted = value;
        nav.classList.toggle('is-lifted', value);
        if (slotW > 0) applyLensVars();
    };

    const settle = (resetDrag = true) => {
        clearHoldTimer();
        nav.classList.remove('is-dragging');
        if (resetDrag) nav.style.setProperty('--bk-drag', '0px');
        setLifted(false);
    };

    const release = (): Gesture | null => {
        if (!gesture) return null;
        const old = gesture;
        gesture = null;
        clearHoldTimer();
        if (nav.hasPointerCapture?.(old.id)) {
            try {
                nav.releasePointerCapture(old.id);
            } catch {
                /* 忽略非活跃指针释放异常 */
            }
        }
        return old;
    };

    const onDragStart = (event: DragEvent) => {
        event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0 || gesture) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const tab = (event.target as Element | null)?.closest<HTMLElement>('.bk-tab');
        if (!tab || !nav.contains(tab)) return;
        const index = items.indexOf(tab);
        if (index < 0) return;
        if (!slotW) measure();

        const rawPrev = Number.parseInt(nav.dataset.bkIndex ?? nav.style.getPropertyValue('--bk-index'), 10);
        const previous = Number.isFinite(rawPrev) && rawPrev >= 0 ? rawPrev : Math.round(pos);
        gesture = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startIndex: index,
            previous,
            moved: false,
            anchor: tab
        };

        // 按下即取消运行的非 CSSTransition WAAPI 动画，防止降级模式动画压死拖动（P2-1）
        const activeOnCurrent = !nav.classList.contains('is-idle') && index === previous;
        if (activeOnCurrent || gliding) {
            cancelLensAnimations(lens);
            if (!gliding) {
                pos = index;
                setLifted(true);
            }
        } else if (!liteMode()) {
            // 非当前格轻点不立即跳变；持续按住超过 HOLD_LIFT_MS 才抬起成 1.24× 放大透镜
            holdTimer = window.setTimeout(() => {
                holdTimer = null;
                if (!gesture || gesture.moved) return;
                cancelGlide();
                cancelLensAnimations(lens);
                pos = gesture.startIndex;
                setLifted(true);
            }, HOLD_LIFT_MS);
        }
    };

    const onPointerMove = (event: PointerEvent) => {
        if (!gesture || event.pointerId !== gesture.id) return;
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;
        if (!gesture.moved && Math.abs(dx) > DRAG_START && Math.abs(dx) > Math.abs(dy)) {
            gesture.moved = true;
            clearHoldTimer();
            cancelGlide();
            cancelLensAnimations(lens);
            nav.classList.add('is-dragging');
            setLifted(true);
            try {
                nav.setPointerCapture(event.pointerId);
            } catch {
                /* 某些浏览器对非指针目标会抛，忽略即可 */
            }
        }
        if (!gesture.moved) return;
        if (liteMode()) {
            const min = -gesture.startIndex * slotW;
            const max = (items.length - 1 - gesture.startIndex) * slotW;
            nav.style.setProperty('--bk-drag', `${Math.min(max, Math.max(min, dx))}px`);
        } else {
            pos = posFromClientX(event.clientX);
            applyLensVars();
        }
    };

    const armSuppressClick = () => {
        clearSuppressClick();
        suppressClick = true;
        suppressTimer = window.setTimeout(() => {
            suppressClick = false;
            suppressTimer = null;
        }, 400);
    };

    const fireSyntheticClick = (target: HTMLElement) => {
        armSuppressClick();
        dispatchingSyntheticClick = true;
        try {
            target.click();
        } finally {
            dispatchingSyntheticClick = false;
        }
    };

    const isOutsideElement = (el: HTMLElement, clientX: number, clientY: number): boolean => {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
    };

    const onPointerUp = (event: PointerEvent) => {
        if (!gesture || event.pointerId !== gesture.id) return;
        const box = nav.getBoundingClientRect();
        const outside = event.clientY < box.top - 28 || event.clientY > box.bottom + 28;
        const { moved, startIndex, previous, anchor } = gesture;
        release();

        if (outside && moved) {
            settle();
            if (liteMode()) nav.style.setProperty('--bk-index', String(previous));
            else if (!nav.classList.contains('is-idle')) glideTo(previous);
            return;
        }

        if (!moved) {
            settle();
            if (!anchor.hasAttribute('href') || outside || isOutsideElement(anchor, event.clientX, event.clientY)) {
                if (liteMode()) nav.style.setProperty('--bk-index', String(previous));
                else if (!nav.classList.contains('is-idle') && Math.abs(pos - previous) > 0.01) glideTo(previous);
            }
            return;
        }

        const targetIndex = liteMode()
            ? Math.min(items.length - 1, Math.max(0, Math.round((event.clientX - box.left - pad - slotW / 2) / (slotW || 1))))
            : Math.min(items.length - 1, Math.max(0, Math.round(pos)));
        const target = items[targetIndex];
        const isMoreButton = !target || !target.hasAttribute('href') || target.hasAttribute('data-bk-more-open');
        settle();

        if (isMoreButton) {
            if (liteMode()) nav.style.setProperty('--bk-index', String(previous));
            else if (!nav.classList.contains('is-idle')) glideTo(previous);
            if (target) {
                fireSyntheticClick(target);
            }
            return;
        }

        if (targetIndex !== startIndex && target) {
            if (!liteMode() && targetIndex === previous && !nav.classList.contains('is-idle')) {
                glideTo(previous);
            }
            fireSyntheticClick(target);
        } else if (targetIndex !== previous) {
            if (liteMode()) nav.style.setProperty('--bk-index', String(previous));
            else if (!nav.classList.contains('is-idle')) glideTo(previous);
        } else if (!liteMode()) {
            glideTo(targetIndex);
        }
    };

    const onPointerCancel = (event: PointerEvent) => {
        if (!gesture || event.pointerId !== gesture.id) return;
        const { previous } = gesture;
        release();
        settle();
        if (liteMode()) nav.style.setProperty('--bk-index', String(previous));
        else if (!nav.classList.contains('is-idle')) glideTo(previous);
    };

    const onClickCapture = (event: MouseEvent) => {
        if (dispatchingSyntheticClick || !suppressClick) return;
        clearSuppressClick();
        event.preventDefault();
        event.stopPropagation();
    };

    const onResize = () => {
        if (gesture?.moved) {
            release();
            settle();
        }
        measure();
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
        ro = new ResizeObserver(() => measure());
        ro.observe(nav);
    }

    measure();
    nav.addEventListener('pointerdown', onPointerDown);
    nav.addEventListener('dragstart', onDragStart);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    nav.addEventListener('click', onClickCapture, true);
    window.addEventListener('resize', onResize);

    return {
        nav,
        measure,
        glideTo,
        cancelGlide,
        destroy() {
            release();
            cancelGlide();
            clearSuppressClick();
            ro?.disconnect();
            nav.removeEventListener('pointerdown', onPointerDown);
            nav.removeEventListener('dragstart', onDragStart);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerCancel);
            nav.removeEventListener('click', onClickCapture, true);
            window.removeEventListener('resize', onResize);
        }
    };
}

/* ------------------------------------------------------------------ *
 * 分段控件（运动 / 足迹、年份 / 省份）：按下时滑块变成透镜
 * ------------------------------------------------------------------ */

const SEGMENTS = '.act-switch, .act-tabs-head, .tside-vtabs';

function bindSegment(control: HTMLElement): () => void {
    const thumb = control.querySelector<HTMLElement>('.act-thumb, .act-tabs-thumb, .tside-vtabs-thumb');
    if (!thumb) return () => {};

    const paint = () => {
        if (reducedMotion() || liteMode()) return;
        const box = thumb.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) return;
        const bend = lensFilter(box.width * 1.07, box.height * 1.14, (box.height * 1.14) / 2);
        if (bend) thumb.style.setProperty('--bk-bend', bend);
    };

    const onPointerDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0) return;
        const item = (event.target as Element | null)?.closest<HTMLElement>('.act-switch-btn, .act-tabs-tab, .tside-vtab');
        if (!item || !control.contains(item)) return;
        control.classList.add('is-lens-pressed');
        paint();
    };

    const release = () => control.classList.remove('is-lens-pressed');

    control.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);

    return () => {
        control.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', release);
        window.removeEventListener('blur', release);
        control.classList.remove('is-lens-pressed');
    };
}

function bindSegments(): () => void {
    const cleanups = [...document.querySelectorAll<HTMLElement>(SEGMENTS)].map((control) => bindSegment(control));
    return () => cleanups.forEach((cleanup) => cleanup());
}

/* ------------------------------------------------------------------ *
 * 顶栏圆按钮 / 胶囊高光 / 地图小玻璃按钮：按压微放大 + 按需折射
 * ------------------------------------------------------------------ */

const BUTTON_SELECTOR = '.bk-btn, .ex-fp-hud-btn, .ex-fp-filter-btn, .ex-map-reset, .ex-map-play, .ex-map-replay-control';

function bindButtonLens(): () => void {
    let pressed: HTMLElement | null = null;
    const pill = document.querySelector<HTMLElement>('.bk-pill');

    const boxWidth = (element: HTMLElement) => element.getBoundingClientRect().width * 1.08;
    const boxHeight = (element: HTMLElement) => element.getBoundingClientRect().height * 1.16;

    const paint = (element: HTMLElement, clientX?: number, clientY?: number) => {
        if (reducedMotion() || liteMode()) return;
        const box = element.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) return;
        if (clientX !== undefined && clientY !== undefined && element.classList.contains('bk-btn')) {
            element.style.setProperty('--lg-x', `${Math.round(((clientX - box.left) / box.width) * 100)}%`);
            element.style.setProperty('--lg-y', `${Math.round(((clientY - box.top) / box.height) * 100)}%`);
        }
        const bend = lensFilter(boxWidth(element), boxHeight(element), boxHeight(element) / 2);
        // 只写 CSS 自定义属性，绝不写行内 backdrop-filter
        if (bend) element.style.setProperty('--bk-bend', bend);
    };

    const onPointerDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0) return;
        const button = (event.target as Element | null)?.closest<HTMLElement>(BUTTON_SELECTOR);
        if (!button || button.hasAttribute('disabled')) return;
        pressed = button;
        paint(button, event.clientX, event.clientY);
        button.classList.add('is-lens-pressed');
    };

    const onPillMove = (event: PointerEvent) => {
        if (!pill || reducedMotion() || liteMode()) return;
        const box = pill.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) return;
        pill.style.setProperty('--lg-x', `${Math.round(((event.clientX - box.left) / box.width) * 100)}%`);
        pill.style.setProperty('--lg-y', `${Math.round(((event.clientY - box.top) / box.height) * 100)}%`);
    };

    const release = () => {
        if (pressed) {
            pressed.classList.remove('is-lens-pressed');
            pressed.style.removeProperty('--bk-bend');
            pressed.style.removeProperty('--lg-x');
            pressed.style.removeProperty('--lg-y');
            pressed.style.removeProperty('backdrop-filter');
            pressed.style.removeProperty('-webkit-backdrop-filter');
        }
        pressed = null;
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    pill?.addEventListener('pointermove', onPillMove);

    return () => {
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('pointerup', release);
        document.removeEventListener('pointercancel', release);
        window.removeEventListener('blur', release);
        pill?.removeEventListener('pointermove', onPillMove);
        release();
    };
}

/* ------------------------------------------------------------------ */

let activeTabLens: TabLensController | null = null;
let bound = false;

/** 获取当前持久化底栏的透镜控制器（若尚未挂载则返回 null）。 */
export function getTabLensController(): TabLensController | null {
    return activeTabLens;
}

/** 绑定一次：持久化底栏仅在元素更换/断连时重建，页面按钮与分段控件随页面重绑。 */
export function bindLenses(): () => void {
    if (bound) return () => {};
    bound = true;

    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
    if (!nav) {
        activeTabLens?.destroy();
        activeTabLens = null;
    } else if (activeTabLens?.nav !== nav) {
        activeTabLens?.destroy();
        activeTabLens = bindTabLens(nav);
    } else {
        activeTabLens.measure();
    }

    const stopButtons = bindButtonLens();
    const stopSegments = bindSegments();
    return () => {
        stopButtons();
        stopSegments();
        if (activeTabLens && !activeTabLens.nav.isConnected) {
            activeTabLens.destroy();
            activeTabLens = null;
        }
        bound = false;
    };
}
