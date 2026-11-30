/**
 * 站内图片灯箱（替代原 medium-zoom 运行时）。
 *
 * 为什么不直接用 medium-zoom：
 * 1. 它的 data-zoom-src 分支要等大图下载完才 _animate()，网慢时点下去几秒没有任何反馈；
 * 2. 没有同组图片的上一张/下一张。
 * 这两件事都得改库内部逻辑，所以直接写成站内模块，外观沿用 medium-zoom 的观感：
 * 从缩略图原位放大到视口内最大尺寸，关闭时缩回原位。
 *
 * 行为：
 * - 点击立刻用已解码的缩略图开始放大（0 延迟），大图在后台加载，期间显示圆环加载态，
 *   到达后淡入替换；
 * - 同组图片（同一个 .memo-photo-stack / .memo-content / .markdown / .kg-gallery）可左右切换，
 *   按钮是本主题的磨砂圆钮，也支持 ← → 和 Esc；
 * - 关闭方式沿用原 medium-zoom 的手感：点图片本身、点遮罩、按 Esc，或者滚动（滚轮/触屏滑动
 *   超过 40px）都会缩回原位；滚动时页面是锁住的，所以缩回去的位置还是点开时那张缩略图；
 * - 打开时锁页面滚动，关闭后把焦点还给被点的缩略图。
 */
export type LightboxOptions = {
    /** 同一组图片的容器选择器；命中最近的那个祖先即为一组 */
    groupSelector?: string;
};

const DEFAULTS: Required<LightboxOptions> = {
    groupSelector: '.memo-photo-stack, .memo-content, .markdown, .kg-gallery, .memo-media'
};

type Parts = {
    root: HTMLDivElement;
    overlay: HTMLDivElement;
    img: HTMLImageElement;
    /** 磨砂占位层：大图没到之前用缩略图放大顶上 */
    thumb: HTMLImageElement;
    spinner: HTMLDivElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    count: HTMLDivElement;
};

let parts: Parts | null = null;
let items: HTMLImageElement[] = [];
let index = 0;
let closeTimer = 0;
let isOpen = false;
let lastFocus: HTMLElement | null = null;
let hdToken = 0;
// 滚轮/触屏滚动的累计位移：超过 SCROLL_CLOSE（和 medium-zoom 的 scrollOffset 一样是 40px）就关闭
let scrollAccum = 0;
let touchStartY = 0;
const SCROLL_CLOSE = 40;

const ARROW_PREV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>';
const ARROW_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>';

function build(): Parts {
    // 换页时 Astro 会整体替换 body，旧节点可能还留在内存里；先清掉任何游离的 .lb
    document.querySelectorAll('.lb').forEach((node) => node.remove());

    const root = document.createElement('div');
    root.className = 'lb';
    root.hidden = true;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '图片查看');

    const overlay = document.createElement('div');
    overlay.className = 'lb-overlay';

    const img = document.createElement('img');
    img.className = 'lb-img';
    img.decoding = 'async';
    img.draggable = false;

    // 磨砂层垫在图片下面：缩略图放大后像素感很强，模糊掉当占位，大图到了再淡出
    const thumb = document.createElement('img');
    thumb.className = 'lb-thumb';
    thumb.alt = '';
    thumb.setAttribute('aria-hidden', 'true');
    thumb.decoding = 'async';
    thumb.draggable = false;
    thumb.hidden = true;

    const spinner = document.createElement('div');
    spinner.className = 'lb-spinner';
    spinner.setAttribute('aria-hidden', 'true');

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'lb-nav is-prev';
    prev.setAttribute('aria-label', '上一张');
    prev.innerHTML = ARROW_PREV;

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'lb-nav is-next';
    next.setAttribute('aria-label', '下一张');
    next.innerHTML = ARROW_NEXT;

    const count = document.createElement('div');
    count.className = 'lb-count';

    root.append(overlay, thumb, img, spinner, prev, next, count);
    document.body.appendChild(root);

    prev.addEventListener('click', (e) => {
        e.stopPropagation();
        step(-1);
    });
    next.addEventListener('click', (e) => {
        e.stopPropagation();
        step(1);
    });
    // 点遮罩关闭，点放大的图片本身也关闭（cursor 本来就是 zoom-out）
    overlay.addEventListener('click', () => close());
    img.addEventListener('click', () => close());

    // 滚动关闭：页面是锁住的，所以不能靠 document 的 scroll 事件，直接听滚轮和触屏滑动
    root.addEventListener('wheel', onWheel, { passive: true });
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: true });

    return { root, overlay, img, thumb, spinner, prev, next, count };
}

/**
 * 目标尺寸：宽度上限 = 大图自身的宽度（避免把 100px 小图拉成满屏糊），
 * 同时不超过视口 92%×90%。长宽比沿用元素自身的 natural 比例（srcset 下会被密度折算，
 * 但比值不变）。大图宽度优先从 URL 里读（我们的 cdn-cgi/image 地址带 width=N，
 * NeoDB 缩略图是 200x200），读不到才退回 naturalWidth。
 */
function fit(aspect: number, widthLimit: number) {
    const vw = window.innerWidth * 0.92;
    const vh = window.innerHeight * 0.9;
    const width = Math.min(widthLimit, vw, vh * aspect);
    const height = width / aspect;
    return { width, height, left: (window.innerWidth - width) / 2, top: (window.innerHeight - height) / 2 };
}

function widthHint(url: string): number {
    const byParam = url.match(/width=(\d+)/);
    if (byParam) return Number(byParam[1]);
    const bySize = url.match(/(\d+)x(\d+)_q\d+/);
    if (bySize) return Number(bySize[1]);
    return 0;
}

const BOX_TRANSITION =
    'width 260ms cubic-bezier(.22,.61,.36,1), height 260ms cubic-bezier(.22,.61,.36,1), left 260ms cubic-bezier(.22,.61,.36,1), top 260ms cubic-bezier(.22,.61,.36,1), opacity 180ms ease, filter 260ms ease';

function setBox(box: { width: number; height: number; left: number; top: number }, animate: boolean) {
    if (!parts) return;
    const p = parts;
    [p.img, p.thumb].forEach((el) => {
        el.style.transition = animate ? BOX_TRANSITION : 'none';
        el.style.width = `${box.width}px`;
        el.style.height = `${box.height}px`;
        el.style.left = `${box.left}px`;
        el.style.top = `${box.top}px`;
    });
    // 模糊量跟着尺寸走：小图轻一点（不然一点开就是一团糊），满屏时也控制在 8px 内，
    // 再重就会糊成一片、并在图片四周渗出一圈光晕，看着像羽化过度
    p.thumb.style.filter = `blur(${Math.min(8, Math.max(2, box.width / 150)).toFixed(1)}px)`;
}

function targetBoxOf(img: HTMLImageElement) {
    const nw = img.naturalWidth || img.width || 1;
    const nh = img.naturalHeight || nw / 1.5;
    const aspect = nw / nh;
    const limit = widthHint(bestCandidate(img)) || nw;
    return fit(aspect, limit);
}

function syncNav() {
    if (!parts) return;
    const many = items.length > 1;
    parts.prev.hidden = !many;
    parts.next.hidden = !many;
    parts.count.hidden = !many;
    parts.count.textContent = many ? `${index + 1} / ${items.length}` : '';
}

/**
 * 加载当前项：先用磨砂缩略图占位，大图到了再淡入替换。
 * 缩略图就是最终图（站内图或已缓存同一张）时不走磨砂层，直接显示。
 */
function loadCurrent() {
    if (!parts) return;
    const p = parts;
    const source = items[index];
    const thumbSrc = source.currentSrc || source.src;
    const hdSrc = source.getAttribute('srcset') ? bestCandidate(source) : thumbSrc;
    const token = ++hdToken;

    p.img.style.opacity = '0';
    p.spinner.hidden = true;

    if (!hdSrc || hdSrc === thumbSrc) {
        p.thumb.hidden = true;
        p.thumb.style.opacity = '0';
        p.img.src = thumbSrc;
        p.img.style.opacity = '1';
        return;
    }

    if (p.thumb.getAttribute('src') !== thumbSrc) p.thumb.src = thumbSrc;
    p.thumb.hidden = false;
    p.thumb.style.opacity = '1';
    // 磨砂层上面转圈：大图还没到的这段时间给个明确的加载提示
    p.spinner.hidden = false;

    const pre = new Image();
    pre.decoding = 'async';
    pre.onload = () => {
        if (token !== hdToken || !p) return;
        p.spinner.hidden = true;
        p.img.src = hdSrc;
        p.img.style.opacity = '1';
        // 大图先淡入，磨砂层晚一点再退，中间不会露出空白
        window.setTimeout(() => {
            if (token !== hdToken || !p) return;
            p.thumb.style.opacity = '0';
        }, 170);
    };
    pre.onerror = () => {
        // 大图失败就停在磨砂版（至少还能看到内容），把转圈收掉
        if (token !== hdToken || !p) return;
        p.spinner.hidden = true;
    };
    pre.src = hdSrc;
}

/** srcset 里挑一个按视口宽度最大但不夸张的候选（medium-zoom 的做法：100vw） */
function bestCandidate(img: HTMLImageElement): string {
    const srcset = img.getAttribute('srcset');
    if (!srcset) return img.currentSrc || img.src;
    const vw = Math.max(window.innerWidth, 1) * (window.devicePixelRatio || 1);
    let best = { w: 0, url: img.currentSrc || img.src };
    srcset.split(',').forEach((part) => {
        const [url, descriptor] = part.trim().split(/\s+/);
        const width = Number((descriptor || '').replace(/[^\d.]/g, ''));
        if (!url || !width) return;
        if (width <= vw && width > best.w) best = { w: width, url };
        if (!best.w && width) best = { w: width, url };
    });
    return best.url;
}

function step(delta: number) {
    if (!parts || items.length < 2) return;
    index = (index + delta + items.length) % items.length;
    hdToken++;
    parts.img.style.opacity = '0';
    parts.thumb.style.opacity = '0';
    window.setTimeout(() => {
        if (!parts) return;
        const box = targetBoxOf(items[index]);
        parts.img.style.transition = 'none';
        setBox(box, false);
        loadCurrent();
        requestAnimationFrame(() => {
            if (!parts) return;
            setBox(box, true);
        });
        syncNav();
    }, 110);
}

/**
 * 重置：换页（ClientRouter）时调用。上一页的 .lb 节点会被 body 替换掉，
 * 但模块里的 parts 还指着它，不重置的话下一次点击只会改到游离节点上，
 * 同时 html 上的 lb-open（锁滚动）也留了下来——表现就是"点图片卡住、刷新才好"。
 */
export function resetLightbox() {
    window.clearTimeout(closeTimer);
    hdToken++;
    scrollAccum = 0;
    document.querySelectorAll('.lb').forEach((node) => node.remove());
    parts = null;
    items = [];
    index = 0;
    isOpen = false;
    window.removeEventListener('keydown', onKeydown);
    document.documentElement.classList.remove('lb-open');
    lastFocus = null;
}

export function openLightbox(source: HTMLImageElement, options: LightboxOptions = {}) {
    // 节点被换页带走时（isConnected=false）视为没有实例
    if (parts && !parts.root.isConnected) resetLightbox();
    const opts = { ...DEFAULTS, ...options };
    const container = source.closest(opts.groupSelector);
    items = container ? Array.from(container.querySelectorAll<HTMLImageElement>('img')) : [source];
    if (!items.includes(source)) items = [source];
    index = Math.max(items.indexOf(source), 0);

    if (!parts) parts = build();
    const p = parts;
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : source;

    scrollAccum = 0;
    const rect = source.getBoundingClientRect();
    p.img.style.transition = 'none';
    p.img.style.opacity = '0';
    p.thumb.style.transition = 'none';
    setBox({ width: rect.width, height: rect.height, left: rect.left, top: rect.top }, false);
    p.root.hidden = false;
    isOpen = true;
    document.documentElement.classList.add('lb-open');
    window.clearTimeout(closeTimer);
    // 先铺上磨砂缩略图（就在原图位置），大图在后台加载；然后才开始放大
    loadCurrent();

    requestAnimationFrame(() => {
        setBox(targetBoxOf(source), true);
    });

    syncNav();
    p.next.focus({ preventScroll: true });
    window.addEventListener('keydown', onKeydown);
    document.addEventListener('astro:before-swap', close, { once: true });
}

function onWheel(event: WheelEvent) {
    if (!isOpen) return;
    scrollAccum += Math.abs(event.deltaY) || Math.abs(event.deltaX);
    if (scrollAccum > SCROLL_CLOSE) {
        scrollAccum = 0;
        close();
    }
}

function onTouchStart(event: TouchEvent) {
    const touch = event.touches[0];
    if (!touch) return;
    touchStartY = touch.clientY;
    scrollAccum = 0;
}

function onTouchMove(event: TouchEvent) {
    const touch = event.touches[0];
    if (!touch || !isOpen) return;
    scrollAccum = Math.abs(touch.clientY - touchStartY);
    if (scrollAccum > SCROLL_CLOSE) {
        scrollAccum = 0;
        close();
    }
}

function onKeydown(event: KeyboardEvent) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
        event.preventDefault();
        close();
    } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
    } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
    }
}

export function close() {
    if (!parts || !isOpen) return;
    const p = parts;
    const source = items[index];
    isOpen = false;
    scrollAccum = 0;
    hdToken++;
    window.removeEventListener('keydown', onKeydown);
    document.documentElement.classList.remove('lb-open');
    p.spinner.hidden = true;

    const rect = source?.getBoundingClientRect();
    if (rect && rect.width > 0) {
        setBox({ width: rect.width, height: rect.height, left: rect.left, top: rect.top }, true);
    } else {
        p.img.style.opacity = '0';
    }

    closeTimer = window.setTimeout(() => {
        p.root.hidden = true;
        p.img.removeAttribute('src');
        p.img.style.opacity = '0';
        p.thumb.hidden = true;
        p.thumb.style.opacity = '0';
        p.thumb.removeAttribute('src');
    }, 240);

    lastFocus?.focus?.({ preventScroll: true });
    lastFocus = null;
}

export function isLightboxOpen() {
    return isOpen;
}
