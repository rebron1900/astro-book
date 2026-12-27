/**
 * 正文图片灯箱的滚轮（触控板横滑切图 / 纵向滚动关闭）与移动端触控手势
 * （双轴锁定跟手、放大态单指平移、双击双触放大）。
 * 所有判定阈值复用 geometry.ts 的纯函数，状态通过 reset() 一次归零。
 */
import {
    SCROLL_CLOSE,
    WHEEL_IDLE_RESET_MS,
    WHEEL_STEP_COOLDOWN_MS,
    WHEEL_STEP_THRESHOLD,
    computeHorizontalDragTransform,
    computeVerticalDragVisual,
    decideDragAxis,
    isDoubleTap,
    shouldTriggerHorizontalSwipe,
    shouldTriggerVerticalClose,
    type DragAxis
} from './geometry';
import type { Parts } from './post-dom';

export interface GestureContext {
    getParts: () => Parts | null;
    isOpen: () => boolean;
    getItemsLength: () => number;
    isZoomed: () => boolean;
    isPanMoved: () => boolean;
    setPanMoved: (value: boolean) => void;
    onStep: (delta: number, options?: { fromDrag?: boolean }) => void;
    onClose: (options?: { dragY?: number }) => void;
    onToggleZoom: (x: number, y: number) => void;
    onPanBy: (dx: number, dy: number) => void;
    resetStageTransform: (animate: boolean) => void;
}

export interface GestureController {
    onWheel: (event: WheelEvent) => void;
    onTouchStart: (event: TouchEvent) => void;
    onTouchMove: (event: TouchEvent) => void;
    onTouchEnd: (event: TouchEvent) => void;
    onTouchCancel: () => void;
    reset: () => void;
    attach: (root: HTMLElement) => void;
}

export function createGestureController(ctx: GestureContext): GestureController {
    let wheelYAccum = 0;
    let wheelXAccum = 0;
    let wheelResetTimer = 0;
    let lastWheelStepAt = 0;

    let dragAxis: DragAxis = 'none';
    let dragStartX = 0;
    let dragStartY = 0;
    let dragLastX = 0;
    let dragLastY = 0;
    let dragStartAt = 0;
    let dragActive = false;
    let touchPanMode = false;

    let lastTapAt = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    function resetTouchFlags() {
        dragActive = false;
        dragAxis = 'none';
        touchPanMode = false;
        ctx.getParts()?.root.classList.remove('is-panning');
    }

    function reset() {
        window.clearTimeout(wheelResetTimer);
        wheelResetTimer = 0;
        wheelYAccum = 0;
        wheelXAccum = 0;
        dragActive = false;
        dragAxis = 'none';
        touchPanMode = false;
        lastTapAt = 0;
        lastTapX = 0;
        lastTapY = 0;
    }

    function onWheel(event: WheelEvent) {
        if (!ctx.isOpen() || ctx.isZoomed()) return;
        window.clearTimeout(wheelResetTimer);
        wheelResetTimer = window.setTimeout(() => {
            wheelYAccum = 0;
            wheelXAccum = 0;
        }, WHEEL_IDLE_RESET_MS);

        const absX = Math.abs(event.deltaX);
        const absY = Math.abs(event.deltaY);

        // 触控板明显横向滑动：多图时切图（带冷却防连跳）
        if (ctx.getItemsLength() > 1 && absX > absY * 1.5 && absX > 4) {
            const now = performance.now();
            if (now - lastWheelStepAt < WHEEL_STEP_COOLDOWN_MS) return;
            wheelXAccum += event.deltaX;
            if (Math.abs(wheelXAccum) >= WHEEL_STEP_THRESHOLD) {
                const dir = wheelXAccum > 0 ? 1 : -1;
                wheelXAccum = 0;
                wheelYAccum = 0;
                lastWheelStepAt = now;
                ctx.onStep(dir);
            }
            return;
        }

        wheelYAccum += absY;
        if (wheelYAccum >= SCROLL_CLOSE) {
            wheelYAccum = 0;
            wheelXAccum = 0;
            ctx.onClose();
        }
    }

    function onTouchStart(event: TouchEvent) {
        if (!ctx.isOpen() || event.touches.length !== 1) {
            resetTouchFlags();
            return;
        }
        const touch = event.touches[0];
        dragActive = true;
        dragAxis = 'none';
        touchPanMode = ctx.isZoomed();
        dragStartX = touch.clientX;
        dragStartY = touch.clientY;
        dragLastX = touch.clientX;
        dragLastY = touch.clientY;
        dragStartAt = performance.now();
        if (touchPanMode) {
            const parts = ctx.getParts();
            parts?.root.classList.add('is-panning');
            if (parts) parts.frame.style.transition = 'none';
        }
    }

    function onTouchMove(event: TouchEvent) {
        const parts = ctx.getParts();
        if (!ctx.isOpen() || !parts || !dragActive) return;
        if (event.touches.length !== 1) {
            resetTouchFlags();
            if (!ctx.isZoomed()) ctx.resetStageTransform(true);
            return;
        }

        const touch = event.touches[0];
        if (touchPanMode && ctx.isZoomed()) {
            if (event.cancelable) event.preventDefault();
            const stepDx = touch.clientX - dragLastX;
            const stepDy = touch.clientY - dragLastY;
            dragLastX = touch.clientX;
            dragLastY = touch.clientY;
            if (Math.hypot(touch.clientX - dragStartX, touch.clientY - dragStartY) > 6) {
                dragAxis = 'x';
            }
            ctx.onPanBy(stepDx, stepDy);
            return;
        }

        const dx = touch.clientX - dragStartX;
        const dy = touch.clientY - dragStartY;
        dragLastX = touch.clientX;
        dragLastY = touch.clientY;

        if (dragAxis === 'none') {
            const nextAxis = decideDragAxis(dx, dy, dragAxis);
            if (nextAxis === 'none') return;
            dragAxis = nextAxis;
            parts.root.classList.add('is-dragging');
            parts.stage.style.transition = 'none';
            parts.overlay.style.transition = 'none';
        }

        if (event.cancelable) event.preventDefault();

        if (dragAxis === 'x') {
            // 横滑也只做位移，舞台不透明度恒为 1，避免遮罩后的缩略图透进大图
            parts.stage.style.transform = computeHorizontalDragTransform(dx, ctx.getItemsLength());
            parts.stage.style.opacity = '1';
        } else {
            const visual = computeVerticalDragVisual(dy);
            parts.stage.style.transform = visual.transform;
            parts.overlay.style.opacity = visual.overlayOpacity;
        }
    }

    function onTouchEnd(event: TouchEvent) {
        const parts = ctx.getParts();
        if (!ctx.isOpen() || !parts || !dragActive) return;
        dragActive = false;
        const axis = dragAxis;
        dragAxis = 'none';
        const wasTouchPan = touchPanMode;
        touchPanMode = false;
        parts.root.classList.remove('is-panning');

        if (axis === 'none') {
            const touch = event.changedTouches[0];
            if (touch && (event.target as HTMLElement | null)?.closest('.lb-frame')) {
                const now = performance.now();
                if (isDoubleTap(lastTapAt, now, lastTapX, lastTapY, touch.clientX, touch.clientY)) {
                    lastTapAt = 0;
                    ctx.setPanMoved(true);
                    ctx.onToggleZoom(touch.clientX, touch.clientY);
                    return;
                }
                lastTapAt = now;
                lastTapX = touch.clientX;
                lastTapY = touch.clientY;
            }
            return;
        }

        if (wasTouchPan) return;

        const dx = dragLastX - dragStartX;
        const dy = dragLastY - dragStartY;
        const elapsed = Math.max(1, performance.now() - dragStartAt);

        if (axis === 'x' && ctx.getItemsLength() > 1) {
            if (shouldTriggerHorizontalSwipe(dx, elapsed, window.innerWidth)) {
                ctx.onStep(dx < 0 ? 1 : -1, { fromDrag: true });
                return;
            }
        } else if (axis === 'y') {
            if (shouldTriggerVerticalClose(dy, elapsed)) {
                ctx.onClose({ dragY: dy });
                return;
            }
        }

        ctx.resetStageTransform(true);
    }

    function onTouchCancel() {
        if (!dragActive) return;
        const wasTouchPan = touchPanMode;
        resetTouchFlags();
        if (!wasTouchPan) ctx.resetStageTransform(true);
    }

    return {
        onWheel,
        onTouchStart,
        onTouchMove,
        onTouchEnd,
        onTouchCancel,
        reset,
        attach: (root: HTMLElement) => {
            root.addEventListener('wheel', onWheel, { passive: true });
            root.addEventListener('touchstart', onTouchStart, { passive: true });
            root.addEventListener('touchmove', onTouchMove, { passive: false });
            root.addEventListener('touchend', onTouchEnd, { passive: true });
            root.addEventListener('touchcancel', onTouchCancel, { passive: true });
        }
    };
}
