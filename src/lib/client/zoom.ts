import { cleanupDetachedLightbox, openLightbox } from './lightbox';

/**
 * 把正文/随记/相册里的图片接上站内灯箱（src/lib/client/lightbox.ts）。
 * 用 data-zoom-initialized 标记防止重复绑定（SPA 导航或无限滚动追加时会重复调用）。
 * 排除 .og-card 内的图片（OG 卡片是链接跳转，不需要放大）。
 */
const SELECTOR = [
    '.markdown img:not(.og-card img):not([data-embed-card] img):not([data-blog-photos] img)',
    '.memo-content img',
    '.memo-media img',
    '.memo-photo-stack img',
    '.tside-memo-photos img',
    '.ex-fp-row-media img'
].join(', ');

export default function initZoom() {
    // 仅在 SPA 换页导致旧灯箱节点脱离 DOM 时清理，避免无限滚动增量绑定误关当前灯箱
    cleanupDetachedLightbox();

    const images = document.querySelectorAll<HTMLImageElement>(`${SELECTOR}:not([data-zoom-initialized])`);
    if (!images.length) return;

    images.forEach((img) => {
        img.addEventListener('click', onClick);
        img.setAttribute('data-zoom-initialized', 'true');
    });
}

function onClick(event: MouseEvent) {
    const img = event.currentTarget;
    if (!(img instanceof HTMLImageElement)) return;
    event.preventDefault();
    openLightbox(img);
}
