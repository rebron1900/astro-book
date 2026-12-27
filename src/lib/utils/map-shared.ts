/**
 * 运动地图与足迹地图共享的纯常量与主题工具。
 * 放在 utils 下供两套独立控制器分别引用，避免控制器目录之间互相 import（AGENTS §9）。
 */
export type MapTheme = 'light' | 'dark';

export const DEM_SOURCE = 'ex-terrain-dem';
export const HILLSHADE_LAYER = 'ex-terrain-hillshade';

export const MAP_STYLES = {
    light: 'mapbox://styles/mapbox/light-v11',
    dark: 'mapbox://styles/mapbox/dark-v11'
} as const;

export const INITIAL_CENTER: [number, number] = [108.14, 33.87];
export const INITIAL_ZOOM = 3.2;

export const ROTATE_PAUSE_MS = 4200;
export const ROTATE_STEP_MS = 40;
export const ROTATE_DEG_PER_MS = 0.0036;

/** 优先读当前页面实际主题明暗 data-theme-type（兼容季节默认主题不改 localStorage），再读 localStorage.themetype */
export function readTheme(): MapTheme {
    const domType = document.documentElement.dataset.themeType;
    if (domType === 'light' || domType === 'dark') return domType;
    try {
        const stored = window.localStorage.getItem('themetype');
        if (stored === 'light' || stored === 'dark') return stored;
    } catch {
        // 隐私模式等 localStorage 不可用的场景，直接看 class
    }
    return document.documentElement.classList.contains('dark') || document.documentElement.classList.contains('christmas') ? 'dark' : 'light';
}

/** 视野动画时长；用户开了「减少动态效果」时直接跳过去 */
export function motionDuration(duration: number): number {
    if (!duration) return 0;
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration;
    } catch {
        return duration;
    }
}
