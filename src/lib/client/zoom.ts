import { openLightbox, resetLightbox } from './lightbox';

/**
 * 把正文/随记/相册里的图片接上站内灯箱（src/lib/client/lightbox.ts）。
 * 用 data-zoom-initialized 标记防止重复绑定（SPA 导航时会重复调用）。
 * 排除 .og-card 内的图片（OG 卡片是链接跳转，不需要放大）。
 */
const SELECTOR = [
    '.markdown img:not(.og-card img)',
    '.memo-content img',
    '.memo-media img',
    '.memo-photo-stack img',
    '.ex-fp-row-media img'
].join(', ');

export default function initZoom() {
    // 换页后先清掉上一页的灯箱节点与锁滚动状态（否则点图会没反应）
    resetLightbox();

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
