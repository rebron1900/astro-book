/**
 * 漫游画布的小地图（分组视图下方缩略图）。
 *
 * 色值在创建与 `theme-changed` 时缓存，绘制时不再每帧 `getComputedStyle`。
 */
import type { FrameState } from '../../vendor/photo-canvas';

export interface MinimapOptions {
    canvas: HTMLCanvasElement;
    flyToWorld: (point: { x: number; y: number }) => void;
}

export interface MinimapController {
    attach: (signal: AbortSignal) => void;
    draw: (frame: FrameState) => void;
    reset: () => void;
    destroy: () => void;
}

const PAD = 24;

export function createMinimap({ canvas, flyToWorld }: MinimapOptions): MinimapController {
    let projection: { s: number; ox: number; oy: number } | null = null;
    let dragging = false;
    let colors = { muted: '#7b8490', link: '#4a8cff' };

    const readColors = () => {
        const styles = getComputedStyle(document.documentElement);
        colors = {
            muted: styles.getPropertyValue('--text-muted').trim() || '#7b8490',
            link: styles.getPropertyValue('--color-link').trim() || '#4a8cff'
        };
    };
    readColors();
    const onThemeChange = () => readColors();
    document.addEventListener('theme-changed', onThemeChange);

    const navigate = (event: PointerEvent) => {
        if (!projection) return;
        const box = canvas.getBoundingClientRect();
        const mx = (event.clientX - box.left) * (canvas.width / Math.max(1, box.width));
        const my = (event.clientY - box.top) * (canvas.height / Math.max(1, box.height));
        flyToWorld({
            x: (mx - projection.ox) / projection.s,
            y: (my - projection.oy) / projection.s
        });
    };

    const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        dragging = true;
        canvas.setPointerCapture?.(event.pointerId);
        navigate(event);
    };
    const onPointerMove = (event: PointerEvent) => {
        if (!dragging) return;
        event.preventDefault();
        event.stopPropagation();
        navigate(event);
    };
    const onPointerUp = (event: PointerEvent) => {
        if (!dragging) return;
        dragging = false;
        event.stopPropagation();
        try {
            canvas.releasePointerCapture?.(event.pointerId);
        } catch {
            // pointercancel 后指针已释放
        }
    };

    return {
        attach: (signal) => {
            canvas.addEventListener('pointerdown', onPointerDown, { signal });
            canvas.addEventListener('pointermove', onPointerMove, { signal });
            canvas.addEventListener('pointerup', onPointerUp, { signal });
            canvas.addEventListener('pointercancel', onPointerUp, { signal });
        },
        draw: (frame) => {
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const bounds = frame.bounds;
            projection = null;
            if (!bounds || bounds.w <= 0 || bounds.h <= 0 || frame.instances.length === 0) return;
            const s = Math.min(
                (canvas.width - 14) / Math.max(bounds.w + PAD, 1),
                (canvas.height - 14) / Math.max(bounds.h + PAD, 1)
            );
            const ox = canvas.width / 2 - (bounds.x + bounds.w / 2) * s;
            const oy = canvas.height / 2 - (bounds.y + bounds.h / 2) * s;
            projection = { s, ox, oy };
            ctx.fillStyle = colors.muted;
            ctx.globalAlpha = 0.28;
            for (const item of frame.instances) {
                ctx.fillRect(
                    item.x * s + ox,
                    item.y * s + oy,
                    Math.max(1.5, item.w * s),
                    Math.max(1.5, item.h * s)
                );
            }
            ctx.globalAlpha = 1;
            ctx.strokeStyle = colors.link;
            ctx.lineWidth = 1.4;
            const scale = frame.camera.scale;
            const viewW = frame.viewport.width / scale;
            const viewH = frame.viewport.height / scale;
            ctx.strokeRect(
                (frame.camera.x - viewW / 2) * s + ox,
                (frame.camera.y - viewH / 2) * s + oy,
                viewW * s,
                viewH * s
            );
        },
        reset: () => {
            projection = null;
        },
        destroy: () => {
            dragging = false;
            projection = null;
            document.removeEventListener('theme-changed', onThemeChange);
        }
    };
}
