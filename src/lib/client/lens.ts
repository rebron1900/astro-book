/**
 * 液态玻璃「透镜」（lens）—— 底部导航的选中格，以及地图上的小玻璃按钮。
 *
 * 效果参考 glisse（MIT，Kelvin Zhang，https://github.com/0kzh/glisse）的 Tab Bar / Button：
 * 玻璃表面被按住时按弹簧曲线上浮（横向 +22px、纵向 +16px 的膨胀），边缘把背后的内容
 * 轻轻弯折，松手落回。这里没有搬那套 React 引擎，只保留看得见的三件事：
 *
 * 1. 上浮：`.bk-glide` 的 transform 由 CSS 变量 --bk-sx / --bk-sy 驱动，JS 只切换状态，
 *    换页时那段 View Transition 的弹性滑动仍然走原来的 `--bk-index`；
 * 2. 弯折：按圆角矩形在 canvas 上生成一张位移图（R/G 通道 = 水平/垂直位移），
 *    塞进 SVG 的 feImage + feDisplacementMap，作为元素的 backdrop-filter。
 *    注意 WebKit Bug #245510：Safari / iOS 全内核只认 backdrop-filter 的 blur 等基础函数，
 *    不支持引用带 feImage/feDisplacementMap 的 SVG 滤镜（滤镜失效导致发白），
 *    因此仅放行非 iOS 的 Chromium/Blink 桌面与安卓内核，其余一律退回纯 CSS 模糊；
 * 3. 拖动：按住选中格可以左右拖，透镜跟着手指走，松手落到最近一格并导航。
 *
 * 位移图按「宽 × 高 × 圆角」缓存，同一尺寸只生成一次；地图按钮按各自尺寸懒生成。
 * 仅当 WebGL2 底栏已真实挂载成功（nav.dataset.bkGlTabs === 'on'）时才让位，不重复绑定。
 */

const GROW_X = 22;
const GROW_Y = 16;

/** 位移图的最大位移（像素，指的是滤镜坐标里的像素，最终会按元素缩放）。 */
const BEND_STRENGTH = 9;

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 系统或降级模式关掉了透明效果：不做弯折，只保留 CSS 的模糊。 */
const liteMode = (): boolean => document.documentElement.dataset.bkLite === 'on';

/**
 * 当前浏览器是否真能渲染 `backdrop-filter: url(#svg)`（含 feImage + feDisplacementMap）。
 * - Safari（含 macOS/iOS）与 iOS 上所有浏览器（含 CriOS 套壳 WebKit）不支持（WebKit Bug #245510）；
 * - Firefox 不支持 backdrop-filter 引用 SVG 位移滤镜；
 * - 仅 Chromium / Edge / Chrome（Blink）放行，并叠一层 CSS.supports 基础校验。
 * 参数可注入，便于在 Node 单测里直接验证 UA 分级。
 */
export function supportsSvgBackdropFilter(
    ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent,
    maxTouchPoints: number = typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0
): boolean {
    if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return false;
    if (!CSS.supports('backdrop-filter', 'blur(2px)') || !CSS.supports('backdrop-filter', 'url(#bk-lens)')) return false;
    if (/Firefox\/|FxiOS\/|Android.*; wv\)/i.test(ua)) return false;
    if (/iP(hone|ad|od)/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) return false;
    // Chrome iOS（CriOS）与 Edge iOS（EdgiOS）底层仍是 WebKit
    if (/CriOS\/|EdgiOS\//i.test(ua)) return false;
    return /Chrome\/|Chromium\//.test(ua);
}

/* ------------------------------------------------------------------ *
 * 位移图 + SVG 滤镜
 * ------------------------------------------------------------------ */

type MapKey = string;

const maps = new Map<MapKey, { url: string; filter: string }>();

/**
 * 画一张圆角矩形的位移图：中心是 (127.5, 127.5) 表示不位移，
 * 越靠近边缘，法线方向的偏移越大，形成一个「边缘厚、中心平」的玻璃透镜。
 */
function paintDisplacement(width: number, height: number, radius: number): string {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width * density));
    canvas.height = Math.max(1, Math.ceil(height * density));
    const context = canvas.getContext('2d');
    if (!context) return '';
    const image = context.createImageData(canvas.width, canvas.height);
    // 玻璃边缘的厚度：太薄看不出弯折，太厚会把中间的内容也拽歪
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
            // 只在边缘一圈里位移：sin 曲线从边缘的 0 涨到峰值再回落到 0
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

/** 取（或按尺寸生成）一张透镜滤镜，返回 `url("#id")` 供 backdrop-filter 使用。 */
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
    // 位移图里 ±BEND_STRENGTH 的偏移 → 实际位移要乘 2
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
 * 底部导航：选中格上浮成透镜，按住可拖动
 * ------------------------------------------------------------------ */

const DRAG_START = 6;

type TabLens = { destroy: () => void };

function bindTabLens(nav: HTMLElement): TabLens {
    // WebGL2 原版 tabLens 接管底栏按压/拖动时，避免两套手势监听互相抢指针
    if (nav.dataset.bkGlTabs === 'on') return { destroy: () => {} };
    const lens = nav.querySelector<HTMLElement>('.bk-glide');
    const items = [...nav.querySelectorAll<HTMLElement>('.bk-tab')];
    if (!lens || items.length === 0) return { destroy: () => {} };

    let slot = 0;
    let height = 0;
    let growX = 1;
    let growY = 1;
    type Gesture = { id: number; startX: number; startY: number; startIndex: number; previous: number; moved: boolean; anchor: HTMLElement };
    let gesture: Gesture | null = null;

    const measure = () => {
        // 量的是没上浮时的原始尺寸：先摘掉缩放，避免越量越大
        nav.classList.remove('is-lifted');
        slot = lens.offsetWidth;
        height = lens.offsetHeight;
        if (slot <= 0 || height <= 0) return;
        growX = (slot + GROW_X) / slot;
        growY = (height + GROW_Y) / height;
        if (reducedMotion() || liteMode()) return;
        const bend = lensFilter(slot + GROW_X, height + GROW_Y, (height + GROW_Y) / 2);
        if (bend) lens.style.setProperty('--bk-bend', bend);
    };

    const indexAt = (clientX: number): number => {
        const box = nav.getBoundingClientRect();
        const style = getComputedStyle(nav);
        const padding = parseFloat(style.paddingLeft) || 0;
        const offset = clientX - box.left - padding;
        return Math.min(items.length - 1, Math.max(0, Math.round((offset - slot / 2) / slot)));
    };

    const cancelLensAnimations = (el: HTMLElement) => {
        if (typeof el.getAnimations !== 'function') return;
        for (const anim of el.getAnimations()) {
            const isCssTransition = typeof CSSTransition === 'function' ? anim instanceof CSSTransition : 'transitionProperty' in anim;
            if (isCssTransition) continue;
            anim.cancel();
        }
    };

    const lift = (index: number) => {
        nav.style.setProperty('--bk-index', String(index));
        nav.style.setProperty('--bk-sx', String(growX));
        nav.style.setProperty('--bk-sy', String(growY));
        nav.classList.add('is-lifted');
    };

    const settle = () => {
        nav.classList.remove('is-dragging');
        nav.classList.remove('is-lifted');
        nav.style.setProperty('--bk-drag', '0px');
        // 回落到原始大小：scale 与位移同一条 transform，用同一个弹性曲线落回去
        nav.style.setProperty('--bk-sx', '1');
        nav.style.setProperty('--bk-sy', '1');
    };

    const release = () => {
        if (!gesture) return null;
        const old = gesture;
        gesture = null;
        if (nav.hasPointerCapture?.(old.id)) nav.releasePointerCapture(old.id);
        return old;
    };

    const onDragStart = (event: DragEvent) => {
        // 锚点默认可拖动：手机上按住一拖就变成「拖链接」，pointermove 直接被取消
        event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0 || gesture) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const tab = (event.target as Element | null)?.closest<HTMLElement>('.bk-tab');
        if (!tab) return;
        const index = items.indexOf(tab);
        if (index < 0) return;
        if (!slot) measure();
        const previous = Number.parseInt(nav.style.getPropertyValue('--bk-index'), 10) || 0;
        gesture = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startIndex: index,
            // 按下去之前的落点：点「更多」或取消拖动时，退回原位
            previous,
            moved: false,
            anchor: tab
        };
        // 只有按在当前激活格上才立刻上浮；点按其他格时不要提前改 --bk-index，
        // 避免 CSS 补间跑到半路被 View Transition 快照截断造成「中断回弹」
        if (!nav.classList.contains('is-idle') && index === previous) {
            cancelLensAnimations(lens);
            lift(index);
        }
    };

    const onPointerMove = (event: PointerEvent) => {
        if (!gesture || event.pointerId !== gesture.id) return;
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;
        if (!gesture.moved && Math.abs(dx) > DRAG_START && Math.abs(dx) > Math.abs(dy)) {
            gesture.moved = true;
            cancelLensAnimations(lens);
            if (!nav.classList.contains('is-lifted')) lift(gesture.startIndex);
            nav.classList.add('is-dragging');
            try {
                nav.setPointerCapture(event.pointerId);
            } catch {
                /* 某些浏览器对非指针目标会抛，忽略即可 */
            }
        }
        if (!gesture.moved) return;
        // 拖到边界就停住，不要跟着手指跑出底栏
        const min = -gesture.startIndex * slot;
        const max = (items.length - 1 - gesture.startIndex) * slot;
        nav.style.setProperty('--bk-drag', `${Math.min(max, Math.max(min, dx))}px`);
    };

    let suppressClick = false;

    const onPointerUp = (event: PointerEvent) => {
        if (!gesture || event.pointerId !== gesture.id) return;
        // 手指离开了底栏（竖直滑动滚页面）：取消，不导航，滑块退回原位
        const box = nav.getBoundingClientRect();
        const outside = event.clientY < box.top - 28 || event.clientY > box.bottom + 28;
        if (outside && gesture.moved) {
            const { previous } = gesture;
            release();
            settle();
            nav.style.setProperty('--bk-index', String(previous));
            return;
        }
        const moved = gesture.moved;
        const index = moved ? indexAt(event.clientX) : gesture.startIndex;
        const from = gesture.startIndex;
        const { previous, anchor } = gesture;
        release();
        if (!moved) {
            // 普通点按：交给原生 click / View Transition 接管位置滑动；
            // 「更多」或未移动的其他格保持原位
            settle();
            if (!anchor.hasAttribute('href')) nav.style.setProperty('--bk-index', String(previous));
            return;
        }
        // 拖过之后落到最近一格：拖到非链接项（「更多」）退回原位；
        // 拖到新格不抢写 --bk-index，交由 target.click() → tabbar.ts 统一写入
        const target = items[index];
        const isMoreButton = !target || !target.hasAttribute('href') || target.hasAttribute('data-bk-more-open');
        settle();
        if (isMoreButton) {
            nav.style.setProperty('--bk-index', String(previous));
            if (target) {
                target.click();
                suppressClick = true;
                window.setTimeout(() => {
                    suppressClick = false;
                }, 400);
            }
            return;
        }
        if (index !== from && target) {
            // 先走我们这一次 click，再把浏览器随 pointerup 补发的那次吞掉（否则会导航回原来那一格）
            target.click();
            suppressClick = true;
            window.setTimeout(() => {
                suppressClick = false;
            }, 400);
        } else if (index !== previous) {
            nav.style.setProperty('--bk-index', String(previous));
        }
    };

    const onPointerCancel = (event: PointerEvent) => {
        if (!gesture || event.pointerId !== gesture.id) return;
        const { previous } = gesture;
        release();
        settle();
        nav.style.setProperty('--bk-index', String(previous));
    };

    const onClickCapture = (event: MouseEvent) => {
        if (!suppressClick) return;
        suppressClick = false;
        event.preventDefault();
        event.stopPropagation();
    };

    // 换页前只释放手势并收起上浮，不做 transition:none 强切，绝不打断 .bk-glide 的左右滑动补间
    const onNavigate = () => {
        release();
        settle();
    };

    const onResize = () => {
        settle();
        measure();
    };

    measure();
    nav.addEventListener('pointerdown', onPointerDown);
    nav.addEventListener('dragstart', onDragStart);
    // 移动 / 松开挂在 window 上：手指拖出底栏、或者底栏本身被换掉，都不会把状态卡在「按住」
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    nav.addEventListener('click', onClickCapture, true);
    document.addEventListener('astro:before-preparation', onNavigate);
    window.addEventListener('resize', onResize);

    return {
        destroy() {
            nav.removeEventListener('pointerdown', onPointerDown);
            nav.removeEventListener('dragstart', onDragStart);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerCancel);
            nav.removeEventListener('click', onClickCapture, true);
            document.removeEventListener('astro:before-preparation', onNavigate);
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
 * 地图上的小玻璃按钮：按下上浮 + 弯折背后的地图
 * ------------------------------------------------------------------ */

const BUTTON_SELECTOR = '.bk-btn, .ex-fp-hud-btn, .ex-fp-filter-btn, .ex-map-reset, .ex-map-play, .ex-map-replay-control';

function bindButtonLens(): () => void {
    let pressed: HTMLElement | null = null;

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
        // 只写 CSS 自定义属性，绝不写行内 backdrop-filter：按压滤镜由 .is-lens-pressed 类挂载，
        // 松手移除类并清理变量后即恢复元素原本的 blur(...) 玻璃样式，零行内残留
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

    const release = () => {
        if (pressed) {
            pressed.classList.remove('is-lens-pressed');
            pressed.style.removeProperty('--bk-bend');
            pressed.style.removeProperty('--lg-x');
            pressed.style.removeProperty('--lg-y');
            // 防御历史版本或第三方脚本写过的行内 backdrop-filter 残留
            pressed.style.removeProperty('backdrop-filter');
            pressed.style.removeProperty('-webkit-backdrop-filter');
        }
        pressed = null;
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);

    return () => {
        document.removeEventListener('pointerdown', onPointerDown);
        document.removeEventListener('pointerup', release);
        document.removeEventListener('pointercancel', release);
        window.removeEventListener('blur', release);
    };
}

/* ------------------------------------------------------------------ */

let bound = false;

/** 绑定一次：底部导航的透镜 + 地图按钮的上浮。 */
export function bindLenses(): () => void {
    if (bound) return () => {};
    bound = true;
    const nav = document.querySelector<HTMLElement>('[data-bk-tabs]');
    const tabs = nav ? bindTabLens(nav) : { destroy: () => {} };
    const stopButtons = bindButtonLens();
    const stopSegments = bindSegments();
    return () => {
        tabs.destroy();
        stopButtons();
        stopSegments();
        bound = false;
    };
}
