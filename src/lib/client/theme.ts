import {
    ACTIVE_SEASONAL,
    DEFAULT_SEASONAL_THEME,
    DEFAULT_SEASONAL_UNTIL_MS,
    SEASONAL_MANUAL_SESSION_KEY,
    SEASONAL_REGISTRY
} from '../../seasonal/config';
import { themes } from '../../config/theme';

/**
 * 应用/切换主题。is:inline 版用于首屏同步执行（防 FOUC），此模块版供 bundle 复用。
 * 两者逻辑保持一致。
 *
 * 季节默认主题（如 12/28 00:00 前的圣诞夜）：
 * - 只给 <html> 加主题 class / data-theme / data-theme-type，绝不写 localStorage.theme/name/themetype，
 *   到期后自动回到访客原本保存的主题；
 * - 访客在配色菜单手动选过主题时，当次标签页会话（sessionStorage）以手动选择为准，不被默认主题盖回。
 * - 若 localStorage.theme 残留已下线主题（如 christmas），自动回落到 'auto' 并同步类名、类型与中文名。
 */
export default function changeTheme() {
    let manualTheme = '';
    try {
        manualTheme = sessionStorage.getItem(SEASONAL_MANUAL_SESSION_KEY) || '';
    } catch {
        manualTheme = '';
    }

    const inDefaultWindow = Boolean(DEFAULT_SEASONAL_THEME) && Date.now() < DEFAULT_SEASONAL_UNTIL_MS;
    const useSeasonalDefault = inDefaultWindow && !manualTheme;
    const storedTheme = localStorage.theme || 'auto';
    const validStoredTheme = themes.some((item) => item.name === storedTheme) ? storedTheme : 'auto';
    const theme = useSeasonalDefault ? DEFAULT_SEASONAL_THEME : validStoredTheme;
    const root = document.documentElement;

    root.setAttribute('data-theme', theme);
    const knownThemeClasses = new Set([
        ...themes.map((item) => item.name),
        ...Object.values(SEASONAL_REGISTRY).map((item) => item.theme.name)
    ]);
    knownThemeClasses.forEach((name) => {
        if (name !== theme) root.classList.remove(name);
    });
    if (theme !== 'auto') {
        root.classList.add(theme);
    } else {
        root.classList.remove('auto');
    }

    if (DEFAULT_SEASONAL_THEME && theme !== DEFAULT_SEASONAL_THEME) {
        root.classList.remove(DEFAULT_SEASONAL_THEME);
    }

    const themeType =
        theme === 'auto'
            ? window.matchMedia('(prefers-color-scheme: dark)').matches
                ? 'dark'
                : 'light'
            : themes.find((item) => item.name === theme)?.type || (localStorage.themetype === 'dark' ? 'dark' : 'light');
    root.dataset.themeType = themeType;

    if (useSeasonalDefault) {
        // 不覆盖访客原有的主题设置；顺带清理早期未上线版本可能留下的 optOut 标记
        if (localStorage.getItem('seasonalOptOut')) localStorage.removeItem('seasonalOptOut');
        root.dataset.activeThemeLabel = ACTIVE_SEASONAL ? ACTIVE_SEASONAL.theme.desc : '圣诞夜';
        return;
    }

    localStorage.themetype = themeType;
    localStorage.name = themes.find((item) => item.name === theme)?.desc || localStorage.name || '自适应';
    if (localStorage.theme !== theme) localStorage.theme = theme;
    root.dataset.activeThemeLabel = localStorage.name;
}
