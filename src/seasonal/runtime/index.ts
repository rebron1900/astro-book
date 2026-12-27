/**
 * 圣诞季节运行时协调器（由 SeasonalDecor.astro 在 christmas 主题激活时按需动态加载）。
 */
import { createSantaEggController, type SantaEggController } from './santa-egg';
import { dedupeSeasonalStyle, getSeasonalWindow, isChristmas, type SleighLaunchOptions } from './shared';
import { createSleighController, type SleighController } from './sleigh';
import { createSnowCapsController, type SnowCapsController } from './snow-caps';
import { createSnowEngine, type SnowEngineController } from './snow-engine';

interface ChristmasRuntimeState {
    sleigh: SleighController;
    snowCaps: SnowCapsController;
    santaEgg: SantaEggController;
    snowEngine: SnowEngineController;
    reducedMotion: MediaQueryList;
    active: boolean;
    listenersBound: boolean;
    handleVisibilityChange: () => void;
    handlePageShow: () => void;
    handleReducedMotionChange: () => void;
}

let runtime: ChristmasRuntimeState | null = null;

function ensureRuntime(): ChristmasRuntimeState {
    if (runtime) return runtime;

    const win = getSeasonalWindow();
    if (win.__sxSnowStop) win.__sxSnowStop();
    win.__sxChristmasBootV5 = true;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const snowEngine = createSnowEngine(reducedMotion);
    const snowCaps = createSnowCapsController();

    let sleighRef: SleighController | null = null;
    const santaEgg = createSantaEggController({
        reducedMotion,
        onMagicSnow: (ms) => snowEngine.triggerMagicSnow(ms),
        onCelebrationFlight: () => {
            if (sleighRef && !sleighRef.isRunning() && isChristmas()) {
                sleighRef.launch({ rtl: Math.random() < 0.5, durSec: 12, force: true });
            }
        }
    });
    const sleigh = createSleighController({
        reducedMotion,
        isHintPhase: () => santaEgg.isHintPhase()
    });
    sleighRef = sleigh;

    win.__sxSleighRun = (opts?: SleighLaunchOptions) => {
        sleigh.launch({ force: true, ...opts });
    };
    win.__sxSantaEgg = (x?: number, y?: number) => {
        santaEgg.triggerEgg(x, y);
    };
    win.__sxSnowStop = () => {
        snowEngine.stop();
    };
    win.__sxSnowStats = () => snowEngine.getStats();

    const state: ChristmasRuntimeState = {
        sleigh,
        snowCaps,
        santaEgg,
        snowEngine,
        reducedMotion,
        active: false,
        listenersBound: false,
        handleVisibilityChange: () => {
            sleigh.syncVisibility();
            snowEngine.sync();
        },
        handlePageShow: () => {
            sleigh.resetIdle();
        },
        handleReducedMotionChange: () => {
            if (reducedMotion.matches) sleigh.stopRunning();
            else if (isChristmas()) sleigh.schedule(4000);
            snowEngine.sync();
        }
    };

    runtime = state;
    return state;
}

function bindGlobalListeners(state: ChristmasRuntimeState): void {
    if (state.listenersBound) return;
    state.listenersBound = true;
    document.addEventListener('visibilitychange', state.handleVisibilityChange);
    window.addEventListener('pageshow', state.handlePageShow);
    state.reducedMotion.addEventListener('change', state.handleReducedMotionChange);
}

function unbindGlobalListeners(state: ChristmasRuntimeState): void {
    if (!state.listenersBound) return;
    state.listenersBound = false;
    document.removeEventListener('visibilitychange', state.handleVisibilityChange);
    window.removeEventListener('pageshow', state.handlePageShow);
    state.reducedMotion.removeEventListener('change', state.handleReducedMotionChange);
}

/** 激活圣诞夜运行时（幂等，首次或由其他主题切回圣诞夜时调用）。 */
export function activateChristmasRuntime(): void {
    if (!isChristmas()) {
        deactivateChristmasRuntime();
        return;
    }
    dedupeSeasonalStyle();
    const state = ensureRuntime();
    const wasActive = state.active;
    state.active = true;
    bindGlobalListeners(state);

    state.snowEngine.activate();
    state.snowCaps.activate();
    state.santaEgg.activate();
    if (!wasActive) {
        state.sleigh.stopRunning();
        state.sleigh.schedule(3500);
    } else if (!state.sleigh.isRunning() && !state.sleigh.hasTimer()) {
        state.sleigh.schedule(6000);
    }
}

/** 切离圣诞夜主题时彻底停止飘雪、雪橇、积雪观察与彩蛋监听。 */
export function deactivateChristmasRuntime(): void {
    if (!runtime) return;
    const state = runtime;
    state.active = false;
    unbindGlobalListeners(state);
    state.sleigh.stopRunning();
    state.snowEngine.deactivate();
    state.snowCaps.deactivate();
    state.santaEgg.deactivate();
}

/** ClientRouter 切页前关闭彩蛋弹窗。 */
export function onSeasonalBeforeSwap(): void {
    runtime?.santaEgg.closeModal();
}

/** ClientRouter 换页 DOM 替换后复位空闲雪橇并补充未装饰按钮雪盖。 */
export function onSeasonalAfterSwap(): void {
    if (!runtime) return;
    runtime.sleigh.resetIdle();
    runtime.snowCaps.onAfterSwap();
}

/** ClientRouter 换页完成后同步雪盖、雪橇排班与飘雪循环。 */
export function onSeasonalRouteLoad(): void {
    if (!runtime) return;
    if (!isChristmas()) {
        deactivateChristmasRuntime();
        return;
    }
    runtime.snowCaps.onPageLoad();
    runtime.sleigh.onRouteLoad();
    runtime.snowEngine.sync();
}
