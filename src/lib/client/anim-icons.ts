/**
 * 图标动效的「何时播放」控制。
 *
 * 动画本体是构建期生成的 CSS（src/styles/animate-icons.css），这里只管调度：
 *
 * - 指针进入 / 键盘聚焦 / 触屏按下 → 给最近的 a|button|label 挂 `.is-animating`；
 * - 类挂上之后与指针无关：鼠标移出也照样播完（CSS 只认这个类，不再绑 :hover）；
 * - 播完（按最长那个节点的时长）再把类摘掉，图标回到静止帧；
 * - 播放中重复触发不重启（鼠标在行内抖、连续点同一格都不会抽动），播完再进才会重播；
 * - 尊重 prefers-reduced-motion：系统关掉动效就完全不挂类。
 *
 * 用文档级委托 + 一次性标记，ClientRouter 换页不会重复绑定。
 */
const HOST_SELECTOR = 'a, button, label';
const PLAYING_CLASS = 'is-animating';

const prefersReducedMotion = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 播放某个宿主里的图标（tabbar 激活态切换时也会直接调它） */
export function playAnimIcon(host: HTMLElement): void {
    if (prefersReducedMotion()) return;
    const icon = host.querySelector<SVGElement>('.anim-icon');
    if (!icon) return;
    if (host.classList.contains(PLAYING_CLASS)) return;

    host.classList.add(PLAYING_CLASS);

    // 下一帧动画才挂上，这时才能读到真实时长；取所有节点里最长的那条。
    requestAnimationFrame(() => {
        const animations = typeof icon.getAnimations === 'function' ? icon.getAnimations({ subtree: true }) : [];
        const longest = animations.reduce((max, animation) => {
            const duration = Number(animation.effect?.getTiming().duration);
            return Number.isFinite(duration) ? Math.max(max, duration) : max;
        }, 0);
        window.setTimeout(() => host.classList.remove(PLAYING_CLASS), Math.max(320, longest) + 60);
    });
}

export function bindAnimIcons(): void {
    if (document.documentElement.dataset.animIcons === '1') return;
    document.documentElement.dataset.animIcons = '1';

    // 鼠标：pointerover 会冒泡，用它做委托；同一宿主内部的移动（子元素之间）忽略。
    document.addEventListener(
        'pointerover',
        (event) => {
            const target = event.target as HTMLElement | null;
            const host = target?.closest<HTMLElement>(HOST_SELECTOR);
            if (!host || !host.querySelector('.anim-icon')) return;
            const from = event.relatedTarget as Node | null;
            if (from && host.contains(from)) return;
            playAnimIcon(host);
        },
        true
    );

    // 触屏 / 触控板点击：导航前先播
    document.addEventListener(
        'pointerdown',
        (event) => {
            const target = event.target as HTMLElement | null;
            const host = target?.closest<HTMLElement>(HOST_SELECTOR);
            if (host) playAnimIcon(host);
        },
        { passive: true, capture: true }
    );

    // 键盘：Tab 聚焦时播一次
    document.addEventListener(
        'focusin',
        (event) => {
            const target = event.target as HTMLElement | null;
            const host = target?.closest<HTMLElement>(HOST_SELECTOR);
            if (host) playAnimIcon(host);
        },
        true
    );
}
