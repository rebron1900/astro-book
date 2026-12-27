/**
 * 沉浸灯箱右下角加载进度卡：视频下载进度优先，视频结束后若原图仍在加载则恢复原图进度。
 */
export type ProgressSnapshot = { visible: boolean; percent: number | null; loaded: number; total: number };

export interface ProgressCardElements {
    progress: HTMLDivElement;
    progressPct: HTMLSpanElement;
    progressBytes: HTMLSpanElement;
    progressTitle: HTMLSpanElement;
}

const HIDDEN: ProgressSnapshot = { visible: false, percent: null, loaded: 0, total: 0 };

export function formatProgressPercent(percent: number): string {
    return `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
}

export function formatProgressBytes(loaded: number, total: number): string {
    return `${(loaded / 1024 / 1024).toFixed(1)}MB / ${(total / 1024 / 1024).toFixed(1)}MB`;
}

export function createProgressCard(els: ProgressCardElements) {
    let imageProgress: ProgressSnapshot = { ...HIDDEN };
    let videoProgress: ProgressSnapshot = { ...HIDDEN };

    function render() {
        const state = videoProgress.visible ? videoProgress : imageProgress;
        els.progress.hidden = !state.visible;
        if (!state.visible) {
            els.progressPct.hidden = true;
            els.progressBytes.hidden = true;
            return;
        }
        els.progressTitle.textContent = '加载中';
        if (state.percent === null) {
            els.progressPct.hidden = true;
        } else {
            els.progressPct.hidden = false;
            els.progressPct.textContent = formatProgressPercent(state.percent);
        }
        if (state.total > 0) {
            els.progressBytes.hidden = false;
            els.progressBytes.textContent = formatProgressBytes(state.loaded, state.total);
        } else {
            els.progressBytes.hidden = true;
        }
    }

    return {
        setImageProgress(visible: boolean, percent: number | null = null, loaded = 0, total = 0) {
            imageProgress = visible ? { visible: true, percent, loaded, total } : { ...HIDDEN };
            render();
        },
        setVideoProgress(visible: boolean, percent: number | null = null, loaded = 0, total = 0) {
            videoProgress = visible ? { visible: true, percent, loaded, total } : { ...HIDDEN };
            render();
        },
        reset() {
            imageProgress = { ...HIDDEN };
            videoProgress = { ...HIDDEN };
            render();
        }
    };
}

export type ProgressCardController = ReturnType<typeof createProgressCard>;
