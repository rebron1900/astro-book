import type { ThemeConfig } from '../config/theme';

/**
 * 季节主题总配置（方便剥离 & 复用到春节等其他节日）
 *
 * 剥离 / 开关方式：
 * - 把 ACTIVE_SEASONAL_ID 改为 null：立即停用全部季节主题、默认主题与页面装饰；
 *   原主题系统（月牙白 / 极夜黑 / 自适应…）完全回到原逻辑。
 * - 新增节日时：在 SEASONAL_REGISTRY 加一项（主题色变量放 src/styles/seasonal/ 下对应文件），
 *   把 ACTIVE_SEASONAL_ID 换成新 id，素材放 public/seasonal/<id>/ 即可。
 */
export interface SeasonalDefinition {
    theme: ThemeConfig;
    /**
     * 为 true 时，在 defaultThemeUntil 之前访客默认看到该主题。
     * 只改页面显示，绝不写 localStorage.theme/name/themetype，到期自动恢复访客原本保存的主题；
     * 访客在配色菜单手动选过主题后，当次标签页会话（sessionStorage）尊重其手动选择。
     */
    defaultTheme: boolean;
    /** 默认主题截止时间（ISO 时间串，带时区） */
    defaultThemeUntil: string;
}

export const SEASONAL_REGISTRY: Record<string, SeasonalDefinition> = {
    christmas: {
        theme: {
            name: 'christmas',
            desc: '圣诞夜',
            type: 'dark',
            info: '🎄 松柏夜绿 × 酒红 × 香槟金，含雪堆、飘雪与圣诞老人雪橇彩蛋'
        },
        defaultTheme: true,
        defaultThemeUntil: '2026-12-28T00:00:00+08:00'
    }
};

/** 当前启用的季节主题 ID；null = 完全关闭（2026-12-28 节后下线圣诞主题，代码与素材保留） */
export const ACTIVE_SEASONAL_ID: string | null = null;

const entry = ACTIVE_SEASONAL_ID ? (SEASONAL_REGISTRY[ACTIVE_SEASONAL_ID] ?? null) : null;

export const ACTIVE_SEASONAL: ({ id: string } & SeasonalDefinition) | null =
    ACTIVE_SEASONAL_ID && entry ? { id: ACTIVE_SEASONAL_ID, ...entry } : null;
export const DEFAULT_SEASONAL_THEME = ACTIVE_SEASONAL?.defaultTheme ? ACTIVE_SEASONAL.theme.name : '';
export const DEFAULT_SEASONAL_UNTIL_MS = ACTIVE_SEASONAL?.defaultTheme ? Date.parse(ACTIVE_SEASONAL.defaultThemeUntil) : 0;
export const SEASONAL_MANUAL_SESSION_KEY = 'seasonalManualTheme';

/** 注入配色菜单的季节主题列表（放在「自适应」之前，保证最后一项仍是自适应） */
export const seasonalThemes: ThemeConfig[] = ACTIVE_SEASONAL ? [ACTIVE_SEASONAL.theme] : [];
