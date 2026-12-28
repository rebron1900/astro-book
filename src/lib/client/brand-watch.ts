/**
 * 站点 brand 的「正在看」状态：每 15s 轮询 Callit 公开只读 `/now-watching`（不直连 Emby、无密钥），
 * 把观影在播/暂停快照同步到 <html> 根类（brand-watching / brand-watch-paused）与 brand-status-store，
 * 由 5A 徽标 CSS 与统一 Hover 单气泡消费。
 *
 * 状态与降级口径（与后端锁定）：
 * - 200 + active:false → 立即清空 brand-watching / brand-watch-paused、写空缓存；
 * - 非 200 / 8s 超时 / 网络异常 / 非法结构 → 保留上一次状态，不清根类与快照；
 * - 页面隐藏时暂停轮询，重新可见/聚焦/上线时立即拉取一次；
 * - ClientRouter 换页：sessionStorage 缓存 + astro:before-swap 提前给新 <html> 挂根类防闪回。
 */
import {
    DEFAULT_NOW_WATCHING_URL,
    WATCH_PAUSED_ROOT_CLASS,
    WATCH_ROOT_CLASS,
    parseNowWatchingResponse,
    readNowWatchingCache,
    watchSubLine,
    writeNowWatchingCache,
    type NowWatchingData
} from '../brand-now-watching';
import { setBrandWatchState } from './brand-status-store';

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

function applyWatchRootClasses(root: { classList: { toggle: (name: string, force?: boolean) => boolean } }, data: NowWatchingData | null): void {
    root.classList.toggle(WATCH_ROOT_CLASS, data !== null);
    root.classList.toggle(WATCH_PAUSED_ROOT_CLASS, Boolean(data?.paused));
}

// ClientRouter 交换新文档前同步挂上观影与暂停根类，避免新页 <html> 先画成其他态再切回。
if (typeof document !== 'undefined') {
    document.addEventListener('astro:before-swap', (event: Event) => {
        const next = (event as Event & { newDocument?: Document }).newDocument;
        if (next) applyWatchRootClasses(next.documentElement, readSessionCache());
    });
}

export function initBrandWatch(): (() => void) | void {
    const icons = Array.from(document.querySelectorAll<HTMLElement>('[data-brand-watch]'));
    if (!icons.length) return;

    const state: { data: NowWatchingData | null } = { data: readSessionCache() };

    const sync = () => {
        applyWatchRootClasses(document.documentElement, state.data);
        const aria = state.data
            ? `1900 此刻${state.data.paused ? '已暂停观看' : '正在看'} ${state.data.title}${state.data.type === 'Episode' ? `（${watchSubLine(state.data)}）` : ''}，查看媒体时间线`
            : '查看媒体时间线';
        icons.forEach((icon) => icon.setAttribute('aria-label', aria));
        setBrandWatchState(state.data);
    };

    // 首屏先用缓存同步一次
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
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('online', tick);
    window.addEventListener('pageshow', tick);

    return () => {
        controller.abort();
        window.clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
        window.removeEventListener('focus', tick);
        window.removeEventListener('online', tick);
        window.removeEventListener('pageshow', tick);
        setBrandWatchState(null);
    };
}
