/**
 * Artalk 验证码桥：点赞等写操作被服务端要求验证码时，弹一个嵌入官方验证页的对话框，
 * 轮询 `/api/v2/captcha/status` 等到 `is_pass`，再让调用方重试原来的写操作。
 *
 * 背景（2026-12 实测 artalk.1900.live v2.10.1）：
 * - 匿名 POST /votes/page/{id}/up 返回 403 `{ need_captcha: true, iframe: true }`；
 * - 验证码类型是 Geetest v4，官方页面 `/api/v2/captcha/` 在 iframe 里自己完成校验，
 *   校验结果按 IP 记在服务端，前端只需要知道「通过了没有」；
 * - 验证通过与 Artalk 的 limiter 规则有关（always / action_limit），
 *   通过后只放行一次写操作，所以重试必须紧接着做。
 *
 * 同一个时间只保留一个验证框；重复调用会先取消上一个。
 */
import { fetchArtalkCaptchaStatus, type ArtalkCaptchaRequiredError } from '../artalk-stats';

const POLL_INTERVAL_MS = 1000;
const TIMEOUT_MS = 90_000;

let cancelActive: (() => void) | null = null;

/** 显示验证码对话框；通过返回 true，取消 / 超时 / 出错返回 false。 */
export function ensureArtalkCaptcha(error?: ArtalkCaptchaRequiredError): Promise<boolean> {
    if (typeof document === 'undefined') return Promise.resolve(false);

    // 已有验证框时先关掉，避免叠两个 iframe 同时验证
    cancelActive?.();

    return new Promise<boolean>((resolve) => {
        const captchaUrl = error?.captchaUrl ?? 'https://artalk.1900.live/api/v2/captcha/';

        const layer = document.createElement('div');
        layer.className = 'artalk-captcha';
        layer.setAttribute('role', 'dialog');
        layer.setAttribute('aria-modal', 'true');
        layer.setAttribute('aria-label', '完成人机验证');

        const panel = document.createElement('div');
        panel.className = 'artalk-captcha-panel';

        const title = document.createElement('p');
        title.className = 'artalk-captcha-title';
        title.textContent = '点赞前需要先完成人机验证';

        const hint = document.createElement('p');
        hint.className = 'artalk-captcha-hint';
        hint.textContent = '这是 Artalk 评论系统的防刷验证，完成后会自动继续点赞。';

        const frame = document.createElement('iframe');
        frame.className = 'artalk-captcha-frame';
        frame.title = '人机验证';
        frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        frame.src = `${captchaUrl}?t=${Date.now()}`;

        const footer = document.createElement('div');
        footer.className = 'artalk-captcha-actions';

        const status = document.createElement('span');
        status.className = 'artalk-captcha-status';
        status.textContent = '等待验证…';

        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'artalk-captcha-cancel';
        cancel.textContent = '取消';

        footer.append(status, cancel);
        panel.append(title, hint, frame, footer);
        layer.append(panel);

        let pollTimer = 0;
        let timeoutTimer = 0;
        let settled = false;

        const onKeydown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                settle(false);
            }
        };

        const stopTimers = () => {
            if (pollTimer) window.clearInterval(pollTimer);
            if (timeoutTimer) window.clearTimeout(timeoutTimer);
            pollTimer = 0;
            timeoutTimer = 0;
        };

        function settle(passed: boolean): void {
            if (settled) return;
            settled = true;
            stopTimers();
            document.removeEventListener('keydown', onKeydown);
            layer.remove();
            if (cancelActive === closeThis) cancelActive = null;
            resolve(passed);
        }

        // 用固定引用判断，避免调用方又开了新的验证框时把新的 cancel 清掉
        const closeThis = () => settle(false);

        const startPolling = () => {
            if (pollTimer || settled) return;
            pollTimer = window.setInterval(async () => {
                try {
                    const result = await fetchArtalkCaptchaStatus();
                    if (settled) return;
                    if (result.isPass) {
                        status.textContent = '验证通过，正在点赞…';
                        settle(true);
                    }
                } catch {
                    // 网络抖动或跨域暂时失败：保持轮询，超时统一收尾
                }
            }, POLL_INTERVAL_MS);
        };

        frame.addEventListener('load', startPolling, { once: true });

        cancel.addEventListener('click', () => settle(false));
        layer.addEventListener('click', (event) => {
            // 点遮罩关闭，点面板内部不关闭
            if (event.target === layer) settle(false);
        });
        document.addEventListener('keydown', onKeydown);

        cancelActive = closeThis;
        timeoutTimer = window.setTimeout(() => {
            if (!settled) status.textContent = '验证超时，请重试';
            settle(false);
        }, TIMEOUT_MS);

        document.body.append(layer);
        cancel.focus({ preventScroll: true });
        // iframe 可能命中缓存不触发 load，起一个兜底轮询
        startPolling();
    });
}
