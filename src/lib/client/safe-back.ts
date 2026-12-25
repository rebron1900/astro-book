/**
 * 安全的「返回上一页」逻辑：
 * 只有 document.referrer 与当前站点同源（且是 http/https）时才 history.back()，
 * 否则（直接打开、外站/微信点进来）兜底回首页，避免把用户带回站外。
 */

export function isSameOriginReferrer(referrer: string, origin: string): boolean {
    if (!referrer || !origin) return false;
    try {
        const url = new URL(referrer);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
        return url.origin === origin;
    } catch {
        return false;
    }
}

export function goBackOrHome(): void {
    if (typeof window === 'undefined') return;
    if (isSameOriginReferrer(document.referrer, window.location.origin)) {
        window.history.back();
    } else {
        window.location.assign('/');
    }
}

/** 给「返回上一页」锚点绑定点击行为（href="/" 作为无 JS 兜底），返回清理函数。 */
export function bindSafeBack(anchor: HTMLAnchorElement | null | undefined): () => void {
    if (!anchor) return () => {};
    const handler = (event: MouseEvent) => {
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        goBackOrHome();
    };
    anchor.addEventListener('click', handler);
    return () => anchor.removeEventListener('click', handler);
}
