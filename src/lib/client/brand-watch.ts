/**
 * 站点 brand 的「正在看」状态：每 15s 轮询 Callit 公开只读 `/now-watching`（不直连 Emby、无密钥），
 * 在播时给 <html> 加 brand-watching（单槽位优先级 正在看 > 正在听 > 默认对勾），
 * 悬停弹出与听歌卡同壳的竖版海报浮卡，点击跳 /timeline/media/。
 *
 * 状态与降级口径（与后端锁定）：
 * - 200 + active:false → 立即清空 brand-watching、写空缓存并收起浮卡（若在听歌则自然回落到音符态）；
 * - 非 200 / 8s 超时 / 网络异常 / 非法结构 → 保留上一次状态，不清 brand-watching；
 * - 页面隐藏时暂停轮询，重新可见/聚焦/上线时立即拉取一次；
 * - ClientRouter 换页：sessionStorage 缓存 + astro:before-swap 提前给新 <html> 挂 brand-watching 防闪回。
 */
import type { Instance } from 'tippy.js';
import {
    DEFAULT_NOW_WATCHING_URL,
    WATCH_ROOT_CLASS,
    formatAlsoListening,
    parseNowWatchingResponse,
    readNowWatchingCache,
    watchSubLine,
    writeNowWatchingCache,
    type NowWatchingData
} from '../brand-now-watching';
import { createScopedTippyPool } from './tippy';
import { updateBrandListenShape } from './music-player';
import { applyBrandCardArrow, computeBrandListenAlign, getBrandListenTrack, hideBrandListenTooltips, subscribeBrandListenTrack } from './brand-listen';
import { buildBrandWatchCard, updateBrandWatchAlsoListening, updateBrandWatchProgress } from './brand-watch-card';

const POLL_MS = 15000;
const REQUEST_TIMEOUT_MS = 8000;

function readSessionCache(): NowWatchingData | null {
    try {
        return readNowWatchingCache(sessionStorage, Date.now())?.data ?? null;
    } catch {
        return null;
    }
}

function writeSessionCache(data: NowWatchingData | null): void {
    try {
        writeNowWatchingCache(sessionStorage, data, Date.now());
    } catch {
        // sessionStorage 不可用时忽略
    }
}

// ClientRouter 交换新文档前同步挂上 brand-watching，避免新页 <html> 先画成 check 或音符再切回观影图标。
if (typeof document !== 'undefined') {
    document.addEventListener('astro:before-swap', (event: Event) => {
        const next = (event as Event & { newDocument?: Document }).newDocument;
        next?.documentElement.classList.toggle(WATCH_ROOT_CLASS, readSessionCache() !== null);
    });
}

/** 结构签名：只含决定卡片结构与文案的字段；positionSeconds 变化走原地进度更新，不重绘海报。 */
function watchSignature(data: NowWatchingData): string {
    return [
        data.type,
        data.title,
        data.episodeTitle,
        data.season ?? '',
        data.episode ?? '',
        data.durationSeconds ?? '',
        data.paused ? 1 : 0,
        data.coverUrl
    ].join('\u0000');
}

export function initBrandWatch(): (() => void) | void {
    const icons = Array.from(document.querySelectorAll<HTMLElement>('[data-brand-watch]'));
    if (!icons.length) return;

    const state: { data: NowWatchingData | null; arrowX: number } = { data: readSessionCache(), arrowX: 0 };
    const pool = createScopedTippyPool();
    const activeCards = new WeakMap<Instance, HTMLElement>();
    const renderedSigs = new Map<Instance, string>();

    const renderInto = (inst: Instance): HTMLElement | null => {
        if (!state.data) return null;
        const card = buildBrandWatchCard(state.data, {
            arrowX: state.arrowX,
            alsoListening: formatAlsoListening(getBrandListenTrack())
        });
        activeCards.set(inst, card);
        renderedSigs.set(inst, watchSignature(state.data));
        inst.setContent(card);
        updateBrandListenShape(card);
        return card;
    };

    const refreshVisibleCards = (icon: HTMLElement, forceRebuild = false) => {
        pool.instances().forEach((inst) => {
            if (!inst.state.isVisible) return;
            const existing = activeCards.get(inst);
            if (!state.data) {
                if (inst.state.isVisible) inst.hide?.();
                return;
            }
            if (forceRebuild || !existing || renderedSigs.get(inst) !== watchSignature(state.data)) {
                const card = renderInto(inst);
                if (card) {
                    inst.popperInstance
                        ?.update()
                        .then(() => {
                            if (!inst.state.isDestroyed) applyBrandCardArrow(card, icon);
                        })
                        .catch(() => {});
                }
            } else {
                updateBrandWatchProgress(existing, state.data, Date.now());
            }
        });
    };

    const sync = () => {
        const watching = Boolean(state.data);
        document.documentElement.classList.toggle(WATCH_ROOT_CLASS, watching);
        if (watching) hideBrandListenTooltips();
        else {
            pool.instances().forEach((inst) => {
                if (inst.state.isVisible) inst.hide?.();
            });
        }
        const aria = state.data
            ? `1900 此刻正在看 ${state.data.title}${state.data.type === 'Episode' ? `（${watchSubLine(state.data)}）` : ''}，查看媒体时间线`
            : '查看媒体时间线';
        icons.forEach((icon) => icon.setAttribute('aria-label', aria));
    };

    icons.forEach((icon) => {
        if (icon.dataset.brandWatchBound === '1') return;
        icon.dataset.brandWatchBound = '1';
        const alignOffset = (popperWidth?: number): [number, number] => {
            if (
                typeof document.querySelector !== 'function' ||
                typeof icon.getBoundingClientRect !== 'function' ||
                typeof window === 'undefined' ||
                !Number.isFinite(window.innerWidth)
            ) {
                state.arrowX = 143;
                return [0, 2];
            }
            const brandRect = document.querySelector('.book-brand')?.getBoundingClientRect();
            const refRect = icon.getBoundingClientRect();
            const result = computeBrandListenAlign({
                iconLeft: refRect.left,
                iconWidth: refRect.width,
                brandLeft: brandRect ? brandRect.left : null,
                viewportWidth: window.innerWidth,
                cardWidth: popperWidth
            });
            state.arrowX = result.arrowX;
            return result.offset;
        };
        pool.createOne(icon, {
            theme: 'brand-listen brand-watch',
            placement: 'bottom-start',
            arrow: false,
            maxWidth: 'min(18.5rem, 92vw)',
            interactive: false,
            appendTo: () => document.body,
            offset: ({ popper }) => alignOffset(popper?.width),
            delay: [100, 40],
            content: () =>
                state.data
                    ? buildBrandWatchCard(state.data, {
                          arrowX: state.arrowX,
                          alsoListening: formatAlsoListening(getBrandListenTrack())
                      })
                    : '',
            onShow: (inst) => {
                const card = renderInto(inst);
                if (!card) return;
                const settle = () => {
                    if (!inst.state.isDestroyed) applyBrandCardArrow(card, icon);
                };
                const updated = inst.popperInstance?.update();
                if (updated && typeof updated.then === 'function') updated.then(settle).catch(() => {});
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(settle);
                else settle();
            }
        });
    });

    // 首屏先用缓存同步一次（若 baseLayout 内联脚本已挂类，这里保持一致并更新 aria-label）
    sync();

    let refreshing = false;
    const refresh = async (controller: AbortController) => {
        if (refreshing || controller.signal.aborted) return;
        refreshing = true;
        const icon = icons[0];
        const url = icon.dataset.nowWatchingUrl || DEFAULT_NOW_WATCHING_URL;
        const requestController = new AbortController();
        const abortRequest = () => requestController.abort();
        controller.signal.addEventListener('abort', abortRequest, { once: true });
        const timeoutId = window.setTimeout(abortRequest, REQUEST_TIMEOUT_MS);
        try {
            const res = await fetch(url, {
                headers: { Accept: 'application/json' },
                cache: 'no-store',
                signal: requestController.signal
            });
            // 非 200（含 503）属于接口异常：保留上一次状态，不清观影徽标。
            if (!res.ok) return;
            const json = await res.json();
            const parsed = parseNowWatchingResponse(json, Date.now());
            if (parsed.kind === 'invalid') return;
            if (parsed.kind === 'inactive') {
                state.data = null;
                writeSessionCache(null);
            } else {
                state.data = parsed.data;
                writeSessionCache(state.data);
            }
            sync();
            refreshVisibleCards(icon);
        } catch {
            // 超时 / 断网 / JSON 解析失败：保持上一次状态，不打断页面
        } finally {
            window.clearTimeout(timeoutId);
            controller.signal.removeEventListener('abort', abortRequest);
            refreshing = false;
        }
    };

    const controller = new AbortController();
    const tick = () => {
        if (document.visibilityState === 'hidden') return;
        void refresh(controller);
    };
    void refresh(controller);
    const timer = window.setInterval(tick, POLL_MS);
    const progressTimer = window.setInterval(() => {
        const data = state.data;
        if (!data) return;
        pool.instances().forEach((inst) => {
            if (!inst.state.isVisible) return;
            const card = activeCards.get(inst);
            if (card) updateBrandWatchProgress(card, data, Date.now());
        });
    }, 1000);
    const unsubListen = subscribeBrandListenTrack(() => {
        const track = getBrandListenTrack();
        pool.instances().forEach((inst) => {
            if (!inst.state.isVisible) return;
            const card = activeCards.get(inst);
            if (card) updateBrandWatchAlsoListening(card, track);
        });
    });
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('online', tick);
    window.addEventListener('pageshow', tick);

    return () => {
        controller.abort();
        window.clearInterval(timer);
        window.clearInterval(progressTimer);
        unsubListen();
        document.removeEventListener('visibilitychange', tick);
        window.removeEventListener('focus', tick);
        window.removeEventListener('online', tick);
        window.removeEventListener('pageshow', tick);
        pool.destroy();
        icons.forEach((icon) => {
            delete icon.dataset.brandWatchBound;
        });
    };
}
