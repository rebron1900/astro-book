/**
 * 时间线卡片 3D 上下翻转（rotateX）+ 方案②「翻转时动态伸缩高」。
 *
 * 本轮挂载三类卡片：
 *   - 月度运动卡 [data-flip-kind="exercise-month"]（背面完整运动清单）
 *   - 剧集聚合卡 [data-flip-kind="emby-group"]（背面当天每集进度）
 *   - 健康卡 [data-flip-kind="health"]（背面评级细则；无评级时组件不输出 data-flip-card）
 *
 * 交互：
 *   - 桌面鼠标（pointerType === 'mouse'）：悬停 / 移出翻转，键盘焦点进入也翻到背面；
 *   - 触屏（pointerType === 'touch'/'pen'）：点按卡片切换，点卡片外部关闭；背面滚动区内的点按/滑动不会误关；
 *   - 键盘：Tab 聚焦后 Enter / Space 切换，Escape 复位；容器维护 aria-pressed。
 *
 * 高度策略（方案②）：
 *   - 正面留在文档流中决定初始高度；翻到背面时通过 .is-measuring 量出背面自然高度，
 *     将 .flip-inner 的 inline height 过渡到背面高度（上限 min(300px, 65vh)）；
 *   - 背面内容超出上限时，由 data-flip-scroll 区域内部滚动，并显示底部渐隐提示。
 *
 * 由 List.astro / CardBlock.astro 通过 onPageLoad 挂载，兼容 astro:page-load 与 View Transitions；
 * 无限加载追加的新卡片由 MutationObserver 补绑，data-flip-bound 防重。
 */
const MAX_BACK_HEIGHT = 300;
const BACK_HEIGHT_RATIO = 0.65;

type Controller = {
    card: HTMLElement;
    apply: () => void;
    reset: () => void;
};

const SELECTOR = '[data-flip-card]';

function backCap(): number {
    return Math.min(MAX_BACK_HEIGHT, window.innerHeight * BACK_HEIGHT_RATIO);
}

function parts(card: HTMLElement) {
    return {
        inner: card.querySelector<HTMLElement>('[data-flip-inner]'),
        front: card.querySelector<HTMLElement>('[data-flip-front]') ?? card.querySelector<HTMLElement>('.flip-front'),
        back: card.querySelector<HTMLElement>('[data-flip-back]') ?? card.querySelector<HTMLElement>('.flip-back'),
        scroll: card.querySelector<HTMLElement>('[data-flip-scroll]')
    };
}

/** 量背面自然高度：临时让正面脱离文档流、背面回到文档流，量完立刻恢复。 */
function measureBackHeight(card: HTMLElement): number {
    const { back } = parts(card);
    if (!back) return 0;
    card.classList.add('is-measuring');
    const height = back.offsetHeight;
    card.classList.remove('is-measuring');
    return height;
}

function updateOverflow(card: HTMLElement): void {
    const { scroll } = parts(card);
    if (!scroll) {
        card.classList.remove('is-scrollable', 'is-at-end');
        return;
    }
    if (!card.classList.contains('is-flipped')) {
        card.classList.remove('is-scrollable', 'is-at-end');
        return;
    }
    const overflow = scroll.scrollHeight > scroll.clientHeight + 2;
    card.classList.toggle('is-scrollable', overflow);
    const atEnd = !overflow || scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2;
    card.classList.toggle('is-at-end', overflow && atEnd);
}

function syncHeight(card: HTMLElement): void {
    const { inner, front } = parts(card);
    if (!inner || !front || card.classList.contains('is-measuring')) return;
    const flipped = card.classList.contains('is-flipped');
    let target: number;
    if (flipped) {
        target = Math.min(measureBackHeight(card), backCap());
    } else {
        target = front.offsetHeight;
    }
    if (target > 0) inner.style.height = `${Math.round(target)}px`;
    updateOverflow(card);
}

function setAria(card: HTMLElement, flipped: boolean): void {
    const { front, back } = parts(card);
    card.setAttribute('aria-pressed', flipped ? 'true' : 'false');
    card.dataset.flipped = flipped ? 'true' : 'false';
    if (flipped) {
        back?.removeAttribute('aria-hidden');
        front?.setAttribute('aria-hidden', 'true');
    } else {
        back?.setAttribute('aria-hidden', 'true');
        front?.removeAttribute('aria-hidden');
    }
}

function setFlipped(card: HTMLElement, flipped: boolean): void {
    const { inner, front } = parts(card);
    if (!inner || !front) return;
    const current = card.classList.contains('is-flipped');
    if (current === flipped) {
        updateOverflow(card);
        return;
    }
    if (flipped) {
        const natural = measureBackHeight(card);
        const target = natural > 0 ? Math.min(natural, backCap()) : 0;
        if (target > 0) inner.style.height = `${Math.round(target)}px`;
        card.classList.add('is-flipped');
        setAria(card, true);
        // 翻面时高度还在过渡，等本帧和过渡结束各判断一次，避免中途误显示滚动提示
        requestAnimationFrame(() => updateOverflow(card));
        window.setTimeout(() => {
            if (card.classList.contains('is-flipped')) updateOverflow(card);
        }, 460);
    } else {
        inner.style.height = `${Math.round(front.offsetHeight)}px`;
        card.classList.remove('is-flipped', 'is-scrollable', 'is-at-end');
        setAria(card, false);
    }
}

export function initCardFlips(): (() => void) | void {
    if (!document.querySelector(SELECTOR)) return;

    const controllers = new Map<HTMLElement, Controller>();
    const resizeObservers: ResizeObserver[] = [];
    const controller = new AbortController();
    const { signal } = controller;

    const bindCard = (card: HTMLElement) => {
        if (card.dataset.flipBound === '1' || controllers.has(card)) return;
        const { inner, front, scroll } = parts(card);
        if (!inner || !front) return;
        card.dataset.flipBound = '1';

        const state = { hovered: false, focused: false, pinned: false };
        let lastPointerType = '';
        let resizeQueued = false;

        const apply = () => {
            setFlipped(card, state.pinned || state.hovered || state.focused);
        };

        const reset = () => {
            state.hovered = false;
            state.focused = false;
            state.pinned = false;
            apply();
            card.classList.remove('is-scrollable', 'is-at-end');
        };

        const isBackScrollTarget = (target: EventTarget | null): boolean => {
            if (!(target instanceof Element)) return false;
            const scrollEl = target.closest('[data-flip-scroll]');
            return Boolean(scrollEl && card.contains(scrollEl));
        };

        card.addEventListener(
            'pointerenter',
            (event) => {
                if (event.pointerType !== 'mouse') return;
                state.hovered = true;
                apply();
            },
            { signal }
        );

        card.addEventListener(
            'pointerleave',
            (event) => {
                if (event.pointerType !== 'mouse') return;
                state.hovered = false;
                apply();
            },
            { signal }
        );

        card.addEventListener(
            'pointerdown',
            (event) => {
                lastPointerType = event.pointerType ?? '';
            },
            { signal }
        );

        card.addEventListener(
            'focusin',
            () => {
                // 只有键盘聚焦（:focus-visible）才自动翻面；鼠标点击 / 触屏点按不靠焦点触发
                if (!card.matches(':focus-visible')) return;
                state.focused = true;
                apply();
            },
            { signal }
        );

        card.addEventListener(
            'focusout',
            (event) => {
                if (!state.focused) return;
                const next = (event as FocusEvent).relatedTarget;
                if (next instanceof Node && card.contains(next)) return;
                state.focused = false;
                apply();
            },
            { signal }
        );

        card.addEventListener(
            'click',
            (event) => {
                // 允许在背面列表里滚动、拖选，点选不误关闭
                if (isBackScrollTarget(event.target)) return;
                if (event.target instanceof Element && event.target.closest('a, button, input, select, textarea, label')) return;
                // 桌面鼠标悬停时已经翻面，点击不改变悬停状态
                if (lastPointerType === 'mouse' && state.hovered) return;
                // 键盘触发的 Enter/Space 已在 keydown 里处理
                if (event.detail === 0) return;
                closeOthers(card);
                const willOpen = !card.classList.contains('is-flipped');
                state.pinned = willOpen;
                apply();
                // 触屏点按会给被点中的文本元素聚焦（例如剧集卡被截断的简介），
                // 顺手 blur 掉，避免 reading-truncation 的 tippy 在翻面后还挂在浮层上。
                const active = document.activeElement;
                if (active instanceof HTMLElement && card.contains(active)) active.blur();
                event.preventDefault();
            },
            { signal }
        );

        card.addEventListener(
            'keydown',
            (event) => {
                if (event.target !== card) return;
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    closeOthers(card);
                    state.pinned = !card.classList.contains('is-flipped');
                    apply();
                } else if (event.key === 'Escape') {
                    state.pinned = false;
                    state.hovered = false;
                    state.focused = false;
                    card.blur();
                    apply();
                }
            },
            { signal }
        );

        scroll?.addEventListener(
            'scroll',
            () => {
                updateOverflow(card);
            },
            { signal, passive: true }
        );

        // 视口宽度变化会改变正面/背面排版高度（尤其翻到背面时），重算一次
        const queueSync = () => {
            if (resizeQueued) return;
            resizeQueued = true;
            requestAnimationFrame(() => {
                resizeQueued = false;
                if (!card.isConnected) return;
                syncHeight(card);
            });
        };
        window.addEventListener('resize', queueSync, { signal });

        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(queueSync);
            ro.observe(front);
            resizeObservers.push(ro);
        }

        controllers.set(card, { card, apply, reset });

        // 初始高度 = 正面自然高度；背面保持隐藏直到翻面
        setAria(card, false);
        inner.style.height = `${Math.round(front.offsetHeight)}px`;
    };

    const bindWithin = (root: ParentNode) => {
        if (root instanceof HTMLElement && root.matches(SELECTOR)) bindCard(root);
        root.querySelectorAll<HTMLElement>(SELECTOR).forEach(bindCard);
    };

    const closeOthers = (current: HTMLElement) => {
        controllers.forEach((entry, other) => {
            if (other === current) return;
            if (!other.classList.contains('is-flipped') && !other.dataset.flipped) {
                // 可能处于 pinned 状态但尚未翻面（理论上不会发生），统一走 reset
            }
            if (other !== current) entry.reset();
        });
    };

    bindWithin(document);

    // 点击卡片外部关闭由点按翻开的背面（触屏场景）
    document.addEventListener(
        'click',
        (event) => {
            const target = event.target;
            if (target instanceof Element && target.closest(SELECTOR)) return;
            controllers.forEach((entry) => {
                if (entry.card.classList.contains('is-flipped')) entry.reset();
            });
        },
        { signal }
    );

    // 时间线无限加载追加的新卡片自动补绑
    const observer = new MutationObserver((records) => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node instanceof Element) bindWithin(node);
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
        observer.disconnect();
        controller.abort();
        resizeObservers.forEach((ro) => ro.disconnect());
        resizeObservers.length = 0;
        controllers.clear();
    };
}
