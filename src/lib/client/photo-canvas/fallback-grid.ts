/**
 * 无 WebGL2 / 上下文丢失时的静态照片网格（纯 DOM，无引擎）。
 */
import type { PhotoItem } from '../../photos/types';
import { createLiveBadgeElement, photoHasVideo } from './live-badges';

export interface FallbackGridOptions {
    canvas: HTMLElement;
    onOpen: (photoId: string) => void;
}

export interface FallbackGridController {
    /** 首次展示时创建容器。 */
    show: () => void;
    /** 按当前照片重建网格。 */
    render: (photos: PhotoItem[]) => void;
    scrollToTop: (smooth: boolean) => void;
    destroy: () => void;
}

export function createFallbackGrid({ canvas, onOpen }: FallbackGridOptions): FallbackGridController {
    let root: HTMLElement | null = null;
    let grid: HTMLElement | null = null;
    let controller = new AbortController();

    const ensure = () => {
        if (root) return;
        root = document.createElement('div');
        root.className = 'canvas-fallback';
        grid = document.createElement('div');
        grid.className = 'canvas-fallback-grid';
        root.append(grid);
        canvas.appendChild(root);
    };

    return {
        show: ensure,
        render: (photos) => {
            ensure();
            if (!grid) return;
            controller.abort();
            controller = new AbortController();
            const { signal } = controller;
            const fragment = document.createDocumentFragment();
            for (const photo of photos) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'canvas-fallback-item';
                button.dataset.photoId = photo.id;
                button.style.background = photo.dominantColor || 'var(--gray-100)';
                button.setAttribute('aria-label', photo.title ? `打开 ${photo.title}` : '打开照片');
                const img = document.createElement('img');
                img.src = photo.thumbUrl;
                img.alt = photo.title || '';
                img.loading = 'lazy';
                img.decoding = 'async';
                img.draggable = false;
                button.appendChild(img);
                if (photoHasVideo(photo)) {
                    const badge = createLiveBadgeElement('canvas-fallback-live');
                    badge.dataset.liveBadge = '';
                    button.appendChild(badge);
                }
                button.addEventListener('click', () => onOpen(photo.id), { signal });
                fragment.appendChild(button);
            }
            grid.replaceChildren(fragment);
        },
        scrollToTop: (smooth) => {
            root?.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
        },
        destroy: () => {
            controller.abort();
            root?.remove();
            root = null;
            grid = null;
        }
    };
}
