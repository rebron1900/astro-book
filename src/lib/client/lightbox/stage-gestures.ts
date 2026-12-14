/**
 * 灯箱舞台的指针手势：拖动平移 / 滑动切图 / 双指捏合缩放 / 滚轮缩放 / 双击。
 *
 * 11 个散落的手势布尔与坐标统一收进判别联合 `GestureState`，同一时间只会是
 * idle / pan / pinch 之一。
 */
export type GestureState =
    | { mode: 'idle' }
    | {
          mode: 'pan';
          pointerId: number;
          lastX: number;
          lastY: number;
          swipeStartX: number;
          swipeDx: number;
          /** 100% 及以下才启用滑动切图 */
          swiping: boolean;
      }
    | {
          mode: 'pinch';
          pointers: Array<{ id: number; x: number; y: number }>;
          distance: number;
          midX: number;
          midY: number;
      };

export interface StageGestureOptions {
    stage: HTMLElement;
    frame: HTMLElement;
    /** 与入口共享的变换状态（scale/tx/ty）。 */
    transform: { scale: number; tx: number; ty: number };
    setZoom: (value: number, anchorX?: number, anchorY?: number) => void;
    resetTransform: (animate?: boolean) => void;
    clampPan: () => void;
    applyTransform: () => void;
    /** 水平滑动超过阈值：dir 为 1 下一张 / -1 上一张。 */
    onSwipe: (dir: number) => void;
    signal: AbortSignal;
}

const SWIPE_THRESHOLD = 50;
const SWIPE_FOLLOW_MAX = 80;

export function attachStageGestures(options: StageGestureOptions): { state: () => GestureState } {
    const { stage, frame, transform, signal } = options;
    let state: GestureState = { mode: 'idle' };

    const isControl = (target: EventTarget | null) =>
        Boolean((target as HTMLElement | null)?.closest('button, a, .plb-nav, .plb-zoom-pill'));

    stage.addEventListener(
        'wheel',
        (event) => {
            event.preventDefault();
            options.setZoom(transform.scale * Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
        },
        { passive: false, signal }
    );

    stage.addEventListener(
        'dblclick',
        (event) => {
            if (isControl(event.target)) return;
            event.preventDefault();
            if (transform.scale > 1.01) options.resetTransform(true);
            else options.setZoom(2.5, event.clientX, event.clientY);
        },
        { signal }
    );

    stage.addEventListener(
        'pointerdown',
        (event) => {
            if (event.button !== 0 || isControl(event.target)) return;
            event.preventDefault();

            if (state.mode === 'pan' && state.pointerId !== event.pointerId) {
                const first = { id: state.pointerId, x: state.lastX, y: state.lastY };
                const second = { id: event.pointerId, x: event.clientX, y: event.clientY };
                // 中途按下第二指：从拖动切到捏合，并取消可能进行中的滑动预览
                frame.style.transition = '';
                frame.style.transform = '';
                state = {
                    mode: 'pinch',
                    pointers: [first, second],
                    distance: Math.hypot(first.x - second.x, first.y - second.y),
                    midX: (first.x + second.x) / 2,
                    midY: (first.y + second.y) / 2
                };
                return;
            }
            if (state.mode === 'pinch') {
                state.pointers.push({ id: event.pointerId, x: event.clientX, y: event.clientY });
                return;
            }

            state = {
                mode: 'pan',
                pointerId: event.pointerId,
                lastX: event.clientX,
                lastY: event.clientY,
                swipeStartX: event.clientX,
                swipeDx: 0,
                swiping: transform.scale <= 1.01
            };
            try {
                stage.setPointerCapture(event.pointerId);
            } catch {
                // 合成事件/边界情况下拿不到捕获时，仍可在舞台内拖动
            }
            stage.classList.add('is-dragging');
        },
        { signal }
    );

    stage.addEventListener(
        'pointermove',
        (event) => {
            if (state.mode === 'pinch') {
                const pointer = state.pointers.find((p) => p.id === event.pointerId);
                if (!pointer) return;
                pointer.x = event.clientX;
                pointer.y = event.clientY;
                if (state.pointers.length >= 2) {
                    const [a, b] = state.pointers;
                    const distance = Math.hypot(a.x - b.x, a.y - b.y);
                    const midX = (a.x + b.x) / 2;
                    const midY = (a.y + b.y) / 2;
                    if (state.distance > 0) options.setZoom(transform.scale * (distance / state.distance), midX, midY);
                    transform.tx += midX - state.midX;
                    transform.ty += midY - state.midY;
                    options.applyTransform();
                    state.distance = distance;
                    state.midX = midX;
                    state.midY = midY;
                }
                return;
            }

            if (state.mode !== 'pan' || state.pointerId !== event.pointerId) return;
            const dx = event.clientX - state.lastX;
            const dy = event.clientY - state.lastY;
            state.lastX = event.clientX;
            state.lastY = event.clientY;
            if (transform.scale > 1.01) {
                event.preventDefault();
                transform.tx += dx;
                transform.ty += dy;
                options.clampPan();
                options.applyTransform();
            } else if (state.swiping) {
                event.preventDefault();
                state.swipeDx = event.clientX - state.swipeStartX;
                const follow = Math.max(-SWIPE_FOLLOW_MAX, Math.min(SWIPE_FOLLOW_MAX, state.swipeDx * 0.35));
                frame.style.transition = 'none';
                frame.style.transform = `translate3d(${follow.toFixed(1)}px, 0, 0)`;
            }
        },
        { signal }
    );

    const endPan = (event: PointerEvent) => {
        if (state.mode === 'pinch') {
            state.pointers = state.pointers.filter((p) => p.id !== event.pointerId);
            if (state.pointers.length < 2) state = { mode: 'idle' };
        } else if (state.mode === 'pan' && state.pointerId === event.pointerId) {
            const dx = state.swipeDx;
            const wasSwiping = state.swiping;
            state = { mode: 'idle' };
            if (wasSwiping) {
                frame.style.transition = '';
                frame.style.transform = '';
                if (Math.abs(dx) > SWIPE_THRESHOLD) {
                    options.onSwipe(dx < 0 ? 1 : -1);
                } else {
                    frame.style.transition = 'transform 180ms ease';
                    window.setTimeout(() => {
                        frame.style.transition = '';
                    }, 200);
                }
            }
        }
        if (stage.hasPointerCapture?.(event.pointerId)) {
            stage.releasePointerCapture(event.pointerId);
        }
        stage.classList.remove('is-dragging');
    };
    stage.addEventListener('pointerup', endPan, { signal });
    stage.addEventListener('pointercancel', endPan, { signal });

    return { state: () => state };
}
