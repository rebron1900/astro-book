/**
 * Artalk 评论区（按需加载）。
 *
 * 只有灯箱切到「评论」Tab 时才会被动态 import，评论 JS 与 CSS 都不进首屏。
 * 每张照片独立 pageKey（/photos/<album>/?p=<photoId>），切换照片或关闭灯箱时由调用方 destroy。
 */
import Artalk from 'artalk';
import 'artalk/dist/Artalk.css';
import { ARTALK_SERVER, ARTALK_SITE } from '../artalk';

export interface ArtalkThread {
    destroy: () => void;
}

export function mountArtalkThread(
    el: HTMLElement,
    pageKey: string,
    onFailure?: (message: string) => void
): ArtalkThread {
    el.replaceChildren();
    const artalk = Artalk.init({
        el,
        server: ARTALK_SERVER,
        site: ARTALK_SITE,
        pageKey,
        pvAdd: false,
        darkMode: true
    });

    if (onFailure) {
        artalk.on('list-failed', (error) => {
            const detail = error as { msg?: unknown; message?: unknown } | undefined;
            const raw = typeof detail?.msg === 'string' && detail.msg
                ? detail.msg
                : typeof detail?.message === 'string' && detail.message
                  ? detail.message
                  : '';
            onFailure(raw || '评论服务暂时不可用');
        });
    }

    return {
        destroy: () => {
            try {
                artalk.destroy();
            } catch {
                // 已经销毁过就忽略
            }
            el.replaceChildren();
        }
    };
}
