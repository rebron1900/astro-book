/**
 * 管理台接口客户端：统一 JSON 请求、登录态与中文错误映射。
 *
 * 目标：面向用户的提示不暴露 `TypeError: Failed to fetch`、`HTTP 500`
 * 这类内部术语；同时把 401 翻译成「登录已过期」交给调用方清 token。
 */

export class ApiError extends Error {
    status?: number;

    constructor(message: string, status?: number) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
    }
}

const HTTP_MESSAGES: Record<number, string> = {
    400: '提交的内容有误，请检查后重试',
    401: '登录已过期，请重新登录',
    403: '没有权限执行这个操作',
    404: '没找到对应的内容',
    413: '文件太大，服务器拒绝了这次上传',
    429: '操作太频繁，请稍后再试'
};

/** 把任意异常翻成一句中文；已知的服务端原因（多为中文）原样透出。 */
/** 把 photo-api 的英文错误码翻成用户能看懂的中文（带限额透传）。 */
export function errorCodeMessage(code: string, limit: number): string {
    if (code === 'invalid_video_size') {
        const mb = limit > 0 ? `（最多 ${Math.round(limit / 1024 / 1024)}MB）` : '';
        return `视频大小超出上限${mb}`;
    }
    if (code === 'invalid_size') return '图片大小超出服务器允许的上限';
    if (code === 'unsupported_video_type') return '视频格式不支持（仅 MOV / MP4）';
    if (code === 'video_conflict') return '同一张照片不能同时作为 Motion Photo 与 Live Photo 上传';
    return '';
}

export function friendlyMessage(error: unknown): string {
    if (error instanceof ApiError) return error.message;
    if (error instanceof DOMException && error.name === 'AbortError') return '请求已取消';
    if (error instanceof TypeError) return '连不上服务器，请检查网络或接口地址';
    if (error instanceof Error) return error.message || '操作失败，请稍后再试';
    return String(error) || '操作失败，请稍后再试';
}

export interface RequestOptions {
    method?: string;
    body?: unknown;
    auth?: boolean;
    signal?: AbortSignal;
}

export interface ApiClientOptions {
    base: () => string;
    token: () => string;
    onUnauthorized: () => void;
}

export interface ApiClient {
    request: <T>(path: string, options?: RequestOptions) => Promise<T>;
}

export function createApiClient({ base, token, onUnauthorized }: ApiClientOptions): ApiClient {
    return {
        async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
            const headers: Record<string, string> = { 'X-Requested-With': 'photo-admin' };
            if (options.auth !== false && token()) headers.Authorization = `Bearer ${token()}`;
            let body: BodyInit | undefined;
            if (options.body !== undefined) {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(options.body);
            }
            const response = await fetch(`${base()}${path}`, {
                method: options.method || 'GET',
                headers,
                body,
                credentials: 'include',
                signal: options.signal
            });
            const text = await response.text();
            let data: unknown = null;
            try {
                data = text ? JSON.parse(text) : null;
            } catch {
                data = text;
            }
            if (!response.ok) {
                if (response.status === 401) onUnauthorized();
                const reason =
                    data && typeof data === 'object' && 'error' in data
                        ? String((data as { error: unknown }).error)
                        : '';
                const limit = data && typeof data === 'object' && 'limit' in data ? Number((data as { limit: unknown }).limit) : 0;
                // 只透出中文原因；英文内部错误码换成友好中文
                const serverText = /[\u4e00-\u9fff]/.test(reason) ? reason : '';
                const codeText = errorCodeMessage(reason, limit);
                const fallback =
                    HTTP_MESSAGES[response.status] ||
                    (response.status >= 500
                        ? '服务器出错了，请稍后再试'
                        : `请求失败（${response.status}）`);
                throw new ApiError(serverText || codeText || fallback, response.status);
            }
            return data as T;
        }
    };
}

/** 捕获异常并弹一句中文提示，返回 undefined 让调用方自行收尾。 */
export async function withErrorToast<T>(
    toast: (text: string) => void,
    task: () => Promise<T>
): Promise<T | undefined> {
    try {
        return await task();
    } catch (error) {
        toast(friendlyMessage(error));
        return undefined;
    }
}
