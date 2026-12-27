/** 客户端常用的 DOM / 环境小工具，避免各组件各写一份。 */
export { escapeHtml } from '../utils/format';

/** 客户端动态向正文容器追加内容后广播的事件（detail.root 携带新内容所在容器），供 scroll-reveal 等补挂。 */
export const CONTENT_APPENDED_EVENT = 'content:appended';

/** 用户是否开启了「减少动态效果」。 */
export function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 下一帧执行（对滚动/尺寸事件做节流用）。 */
export function onNextFrame(callback: () => void): void {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(callback);
    else setTimeout(callback, 16);
}
