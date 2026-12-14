/**
 * 漫游画布的缩放 HUD：百分比显示、单击居中、双击/回车进入输入态。
 */
export interface ZoomHudOptions {
    label: HTMLElement | null;
    input: HTMLInputElement | null;
    /** 当前是否允许缩放（分组视图、非降级态）。 */
    zoomable: () => boolean;
    getScale: () => number;
    getLimits: () => { min: number; max: number } | null;
    zoomBy: (factor: number) => void;
    reset: () => void;
}

export interface ZoomHudController {
    attach: (signal: AbortSignal) => void;
    /** 同步百分比文案（内部做脏检查，避免每帧写 DOM）。 */
    setText: (text: string) => void;
    destroy: () => void;
}

export function createZoomHud(options: ZoomHudOptions): ZoomHudController {
    const { label, input } = options;
    let lastText = '';
    let editing = false;
    let clickTimer = 0;

    const setEditor = (open: boolean) => {
        if (!label || !input) return;
        editing = open;
        input.hidden = !open;
        label.hidden = open;
    };

    const openEditor = () => {
        if (!label || !input || !options.zoomable()) return;
        setEditor(true);
        input.value = String(Math.round(options.getScale() * 100));
        input.focus({ preventScroll: true });
        input.select();
    };

    const commit = () => {
        if (!input || !editing) return;
        editing = false;
        const raw = Number.parseFloat(input.value.replace(/[%％]/g, '').replace(',', '.'));
        setEditor(false);
        const limits = options.getLimits();
        const scale = options.getScale();
        if (!Number.isFinite(raw) || raw <= 0 || !limits) return;
        const target = Math.min(limits.max, Math.max(limits.min, raw / 100));
        const factor = target / scale;
        if (Math.abs(factor - 1) < 1e-4) return;
        options.zoomBy(factor);
    };

    const cancel = () => {
        if (!editing) return;
        setEditor(false);
        if (input) input.value = '';
    };

    return {
        attach: (signal) => {
            if (!label || !input) return;
            label.addEventListener(
                'click',
                (event) => {
                    if (event.detail > 1) return;
                    window.clearTimeout(clickTimer);
                    clickTimer = window.setTimeout(() => {
                        clickTimer = 0;
                        options.reset();
                    }, 220);
                },
                { signal }
            );
            label.addEventListener(
                'dblclick',
                (event) => {
                    event.preventDefault();
                    window.clearTimeout(clickTimer);
                    clickTimer = 0;
                    openEditor();
                },
                { signal }
            );
            label.addEventListener(
                'keydown',
                (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    options.reset();
                },
                { signal }
            );
            input.addEventListener(
                'keydown',
                (event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        commit();
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        cancel();
                    }
                },
                { signal }
            );
            input.addEventListener('blur', commit, { signal });
        },
        setText: (text) => {
            if (!label || text === lastText) return;
            label.textContent = text;
            lastText = text;
        },
        destroy: () => {
            window.clearTimeout(clickTimer);
        }
    };
}
