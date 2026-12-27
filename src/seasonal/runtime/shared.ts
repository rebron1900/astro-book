/**
 * 圣诞季节运行时共享工具与类型定义。
 */

export interface SleighLaunchOptions {
    rtl?: boolean;
    durSec?: number;
    force?: boolean;
}

export interface SnowStats {
    running: boolean;
    frames: number;
    flakes: number;
}

export interface SeasonalWindow extends Window {
    __sxChristmasBootV5?: boolean;
    __sxSleighRun?: (opts?: SleighLaunchOptions) => void;
    __sxSantaEgg?: (x?: number, y?: number) => void;
    __sxSnowStop?: () => void;
    __sxSnowStats?: () => SnowStats;
    webkitAudioContext?: typeof AudioContext;
}

export function getSeasonalWindow(): SeasonalWindow {
    return window as SeasonalWindow;
}

export function isChristmas(): boolean {
    return document.documentElement.classList.contains('christmas');
}

export function getSeasonalLayer(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.sx-layer');
}

/** 清理可能残留的重复季节样式标签（防旧标签页 HMR 或换页留下两份规则互相覆盖）。 */
export function dedupeSeasonalStyle(): void {
    const styles = document.querySelectorAll('style[data-sx-seasonal]');
    for (let i = 1; i < styles.length; i++) {
        styles[i].remove();
    }
}
