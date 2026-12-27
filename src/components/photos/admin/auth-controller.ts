/**
 * 后台登录态、API 端点白名单、Bearer token（仅 sessionStorage）、busy 锁与 toast。
 */
import { createSignal, onCleanup, onMount } from 'solid-js';
import { createApiClient, friendlyMessage } from './api';
import { PASSWORD_FIELD } from './forms';
import type { AuthState } from './state';
import { INITIAL_AUTH } from './state';
import { DEFAULT_LOCAL_HOSTS, normalizeEndpoint } from './view-model';
import type { BusyOp, ToastKind } from './controller-types';

export const DEFAULT_API_BASE =
    ((import.meta.env.PUBLIC_PHOTOS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') || '/photos-api';
export const TOKEN_KEY = 'photo_admin_token';
export const API_BASE_KEY = 'photo_admin_api_base';
/** 生产构建不暴露端点编辑；开发构建默认展开。 */
export const ENDPOINT_EDITABLE = import.meta.env.DEV;

export interface AdminAuthControllerOptions {
    /** checkAuth / login 成功后拉库与评分（与原版顺序一致：先 loadLibrary，再触发 loadRatings）。 */
    onAuthenticated: () => Promise<void> | void;
    /** logout 时清理图库、选择、上传与弹窗状态。 */
    onLoggedOut: () => void;
}

export function createAuthController(options: AdminAuthControllerOptions) {
    const readStoredApiBase = (): string => {
        const stored = sessionStorage.getItem(API_BASE_KEY);
        if (!stored) return DEFAULT_API_BASE;
        const clean = normalizeEndpoint(stored, ENDPOINT_EDITABLE, DEFAULT_LOCAL_HOSTS);
        if (clean) return clean;
        sessionStorage.removeItem(API_BASE_KEY);
        return DEFAULT_API_BASE;
    };

    const [apiBase, setApiBase] = createSignal(readStoredApiBase());
    const [endpointDraft, setEndpointDraft] = createSignal(apiBase());
    const [endpointOpen, setEndpointOpen] = createSignal(ENDPOINT_EDITABLE);
    const [token, setToken] = createSignal(sessionStorage.getItem(TOKEN_KEY) || '');
    const [passphrase, setPassphrase] = createSignal('');
    const [auth, setAuth] = createSignal<AuthState>(INITIAL_AUTH);
    const authed = () => auth().phase === 'authed';
    const authChecked = () => auth().phase !== 'checking';

    const [busyOps, setBusyOps] = createSignal<Partial<Record<BusyOp, boolean>>>({});
    const busyOf = (op: BusyOp) => Boolean(busyOps()[op]);
    const begin = (op: BusyOp) => setBusyOps((ops) => ({ ...ops, [op]: true }));
    const end = (op: BusyOp) =>
        setBusyOps((ops) => {
            const next = { ...ops };
            delete next[op];
            return next;
        });

    const [toast, setToast] = createSignal<{ text: string; kind: ToastKind } | null>(null);
    let toastTimer: number | undefined;
    function toastMessage(text: string, kind: ToastKind = 'info') {
        setToast({ text, kind });
        if (toastTimer) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => setToast(null), 4200);
    }
    onCleanup(() => {
        if (toastTimer) window.clearTimeout(toastTimer);
    });

    const api = createApiClient({
        base: () => apiBase(),
        token: () => token(),
        onUnauthorized: () => {
            saveToken('');
            setAuth({ phase: 'guest' });
        }
    });
    const request = api.request;

    function saveToken(next: string) {
        setToken(next);
        if (next) sessionStorage.setItem(TOKEN_KEY, next);
        else sessionStorage.removeItem(TOKEN_KEY);
    }

    function saveApiBase(next: string): boolean {
        const clean = normalizeEndpoint(next, ENDPOINT_EDITABLE, DEFAULT_LOCAL_HOSTS);
        if (!clean) {
            toastMessage(
                ENDPOINT_EDITABLE
                    ? '接口地址只能是 / 开头的同源路径，开发环境可用 http://127.0.0.1 或 http://localhost'
                    : '接口地址只能是 / 开头的同源路径',
                'error'
            );
            return false;
        }
        setApiBase(clean);
        setEndpointDraft(clean);
        sessionStorage.setItem(API_BASE_KEY, clean);
        return true;
    }

    async function checkAuth() {
        try {
            const me = await request<{ authenticated: boolean }>('/auth/me');
            if (me.authenticated) {
                setAuth({ phase: 'authed' });
                await options.onAuthenticated();
                return;
            }
            if (token()) saveToken('');
            setAuth({ phase: 'guest' });
        } catch (error) {
            setAuth({ phase: 'guest' });
            if (token()) toastMessage(friendlyMessage(error), 'error');
        }
    }

    function applyEndpoint() {
        if (!saveApiBase(endpointDraft())) return;
        setEndpointOpen(false);
        if (authed()) void checkAuth();
    }

    async function login() {
        if (busyOf('login')) return;
        if (endpointDraft().trim().replace(/\/+$/, '') !== apiBase() && !saveApiBase(endpointDraft())) return;
        begin('login');
        try {
            const result = await request<{ ok: boolean; token: string }>('/auth/login', {
                method: 'POST',
                auth: false,
                body: { [PASSWORD_FIELD]: passphrase() }
            });
            saveToken(result.token || '');
            setPassphrase('');
            setAuth({ phase: 'authed' });
            await options.onAuthenticated();
            toastMessage('已登录');
        } catch (error) {
            toastMessage(friendlyMessage(error), 'error');
        } finally {
            end('login');
        }
    }

    async function logout() {
        try {
            await request('/auth/logout', { method: 'POST' });
        } catch {
            // 本地清掉即可
        }
        saveToken('');
        setAuth({ phase: 'guest' });
        options.onLoggedOut();
        toastMessage('已退出');
    }

    onMount(() => {
        void checkAuth();
    });

    return {
        apiBase,
        endpointDraft,
        endpointOpen,
        token,
        passphrase,
        auth,
        authed,
        authChecked,
        setPassphrase,
        setEndpointDraft,
        setEndpointOpen,
        setAuth,
        busyOf,
        begin,
        end,
        toast,
        setToast,
        toastMessage,
        request,
        saveApiBase,
        applyEndpoint,
        checkAuth,
        login,
        logout
    };
}

export type AdminAuthController = ReturnType<typeof createAuthController>;
