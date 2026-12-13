import { escapeHtml } from './client/dom';
import { normalizeData } from './utils/help';

/** 联邦互动接口：主键统一用文章 slug。 */
export const FEDI_INTERACTIONS_ENDPOINT = 'https://less.190102.xyz:4433/api/fedi/interactions';
export const FEDIVERSE_STATUS_BASE = 'https://social.1900.live/@1900/statuses/';

export interface FediAuthor {
    id?: string;
    name?: string;
    username?: string;
    acct?: string;
    avatar?: string;
    url?: string;
}

export interface FediReply {
    id?: string;
    content?: string;
    created_at?: string;
    url?: string;
    author?: FediAuthor;
}

/** 与 less 端冻结的响应契约保持一致。 */
export interface FediInteractionsResponse {
    ok: boolean;
    mapped: boolean;
    toot_id: string | null;
    toot_url?: string | null;
    stats: { replies_count: number; favourites_count: number };
    favourites: FediAuthor[];
    replies: FediReply[];
}

export interface FediInteractionItem {
    kind: 'reply' | 'like';
    author: FediAuthor;
    reply?: FediReply;
}

export interface FediTippyHandle {
    destroy(): void;
}

export type FediTippyFactory = (target: Element, options: Record<string, unknown>) => FediTippyHandle[];

type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status?: number; json: () => Promise<unknown> }>;

export interface InitActivityPubOptions {
    /** 测试注入用；默认当前 document。 */
    root?: ParentNode;
    /** 测试注入用；默认 FEDI_INTERACTIONS_ENDPOINT。 */
    endpoint?: string;
    /** 测试注入用；默认全局 fetch。 */
    fetchImpl?: FetchLike;
    /** 测试注入用；默认 client/tippy 的 createTippy。 */
    tippyFactory?: FediTippyFactory;
}

/** 破图兜底：内联 SVG，不依赖网络。 */
const FALLBACK_AVATAR =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 60 60'%3E%3Crect width='60' height='60' fill='%23e5e7eb'/%3E%3Ccircle cx='30' cy='23' r='11' fill='%239ca3af'/%3E%3Cpath d='M9 58c3-13 11-19 21-19s18 6 21 19' fill='%239ca3af'/%3E%3C/svg%3E";

let activeController: AbortController | null = null;
let activeTippy: FediTippyHandle[] = [];

function destroyActiveTippy(): void {
    for (const instance of activeTippy) {
        try {
            instance.destroy();
        } catch {
            // 已被全局 tippy 生命周期销毁过的实例，忽略即可
        }
    }
    activeTippy = [];
}

/**
 * 导航前 / 重新初始化前清理：取消在途请求，销毁本模块创建的 Tippy 实例。
 * 可安全重复调用。
 */
export function cleanupActivityPubInteractions(): void {
    activeController?.abort();
    activeController = null;
    destroyActiveTippy();
}

/** 只接受 http(s) 绝对地址，其余一律视为不可用。 */
export function toSafeHttpUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (!raw) return null;
    try {
        const parsed = new URL(raw);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
    } catch {
        return null;
    }
}

export function isSafeAvatarUrl(value: unknown): value is string {
    return toSafeHttpUrl(value) !== null;
}

/** 优先使用后端给的 toot_url，兜底按 toot_id 拼；每次都是完整 URL，绝不做追加。 */
export function resolveTootUrl(data: Pick<FediInteractionsResponse, 'toot_id' | 'toot_url'> | null | undefined): string {
    if (!data) return '';
    const direct = toSafeHttpUrl(data.toot_url);
    if (direct) return direct;
    const id = typeof data.toot_id === 'string' ? data.toot_id.trim() : '';
    return id ? `${FEDIVERSE_STATUS_BASE}${encodeURIComponent(id)}` : '';
}

function timestamp(value: string | undefined): number {
    if (typeof value !== 'string' || !value.trim()) return Number.NEGATIVE_INFINITY;
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

/** 回复按时间倒序；点赞没有 created_at，稳定地排在回复之后。 */
export function buildInteractionItems(data: FediInteractionsResponse): FediInteractionItem[] {
    const replies = data.replies
        .filter((reply): reply is FediReply => !!reply && typeof reply === 'object')
        .map<FediInteractionItem>((reply) => ({
            kind: 'reply',
            author: reply.author ?? {},
            reply
        }))
        .sort((a, b) => timestamp(b.reply?.created_at) - timestamp(a.reply?.created_at));

    const likes = data.favourites
        .filter((author): author is FediAuthor => !!author && typeof author === 'object')
        .map<FediInteractionItem>((author) => ({ kind: 'like', author }));

    return [...replies, ...likes];
}

function isInteractionsResponse(value: unknown): value is FediInteractionsResponse {
    if (!value || typeof value !== 'object') return false;
    const data = value as Record<string, unknown>;
    const stats = data.stats as Record<string, unknown> | undefined;
    return (
        typeof data.ok === 'boolean' &&
        typeof data.mapped === 'boolean' &&
        !!stats &&
        typeof stats.replies_count === 'number' &&
        typeof stats.favourites_count === 'number' &&
        Array.isArray(data.favourites) &&
        Array.isArray(data.replies)
    );
}

function isAbortError(error: unknown): boolean {
    return !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError';
}

function isDetached(node: HTMLElement): boolean {
    return node.isConnected === false;
}

function hideContainer(container: HTMLElement): void {
    container.hidden = true;
    container.classList.remove('loaded');
    container.querySelector<HTMLElement>('.discussion-avatar-list')?.replaceChildren();
}

function showContainer(container: HTMLElement): void {
    container.hidden = false;
    container.classList.add('loaded');
}

async function loadDefaultTippyFactory(): Promise<FediTippyFactory> {
    const mod = await import('./client/tippy');
    return (target, options) => mod.createTippy(target, options as Parameters<typeof mod.createTippy>[1]);
}

function authorName(author: FediAuthor): string {
    return author.name || author.username || author.acct || '联邦宇宙用户';
}

/** 用 DOM 构造节点，远端文本只经 textContent / escapeHtml 进入页面。 */
function renderInteractions(container: HTMLElement, data: FediInteractionsResponse, tippyFactory: FediTippyFactory): void {
    const list = container.querySelector<HTMLElement>('.discussion-avatar-list');
    if (!list) return;

    list.replaceChildren();
    const doc = container.ownerDocument;

    for (const item of buildInteractionItems(data)) {
        const author = item.author;
        const name = authorName(author);

        const li = doc.createElement('li');
        const wrap = doc.createElement('div');
        wrap.className = `comment-user-avatar ${item.kind}`;

        const img = doc.createElement('img');
        img.setAttribute('class', 'avatar avatar-60 photo');
        img.setAttribute('loading', 'lazy');
        img.setAttribute('alt', name);
        img.setAttribute('data-type', item.kind);
        if (author.id) img.setAttribute('data-user-id', String(author.id));

        const avatar = toSafeHttpUrl(author.avatar);
        img.src = avatar ?? FALLBACK_AVATAR;
        img.onerror = () => {
            img.onerror = null;
            if (img.src !== FALLBACK_AVATAR) {
                img.src = FALLBACK_AVATAR;
            } else {
                img.removeAttribute('src');
            }
        };

        wrap.appendChild(img);
        li.appendChild(wrap);
        list.appendChild(li);

        if (item.kind === 'reply') {
            const reply = item.reply ?? {};
            const summary = `<div class="fedi-reply-content">${escapeHtml(reply.content ?? '')}</div>` +
                `<hr style="border: solid 1px var(--gray-200);" />` +
                `<div class="text-right">by ${escapeHtml(name)} <em>${escapeHtml(normalizeData(reply.created_at) ?? '')}</em></div>`;
            activeTippy.push(
                ...tippyFactory(img, {
                    theme: 'light',
                    allowHTML: true,
                    interactive: true,
                    maxWidth: 350,
                    delay: [100, 0],
                    content: summary
                })
            );
        } else {
            activeTippy.push(
                ...tippyFactory(img, {
                    allowHTML: true,
                    delay: [100, 0],
                    content: `by ${escapeHtml(name)} 💖`
                })
            );
        }
    }

    const codeEl = container.querySelector<HTMLElement>('.social-note code');
    if (codeEl) codeEl.textContent = resolveTootUrl(data);
}

/**
 * 加载并渲染联邦互动头像墙。
 * 无 slug / 未映射 / 无互动 / 请求失败都静默隐藏，不打断页面。
 */
export default async function initActivityPubInteractions(options: InitActivityPubOptions = {}): Promise<void> {
    cleanupActivityPubInteractions();

    const root = options.root ?? (typeof document === 'undefined' ? null : document);
    if (!root) return;

    const container = root.querySelector<HTMLElement>('#activitypub');
    if (!container) return;

    const slug = (container.dataset.slug ?? '').trim();
    if (!slug) {
        hideContainer(container);
        return;
    }

    const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? (fetch as FetchLike) : null);
    if (!fetchImpl) {
        hideContainer(container);
        return;
    }

    const controller = new AbortController();
    activeController = controller;

    try {
        const endpoint = options.endpoint ?? FEDI_INTERACTIONS_ENDPOINT;
        const separator = endpoint.includes('?') ? '&' : '?';
        const url = `${endpoint}${separator}slug=${encodeURIComponent(slug)}`;
        const response = await fetchImpl(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status ?? 'error'}`);

        const raw = await response.json();
        if (controller.signal.aborted || isDetached(container)) return;
        if (!isInteractionsResponse(raw) || !raw.ok || !raw.mapped) {
            hideContainer(container);
            return;
        }
        if (raw.stats.replies_count === 0 && raw.stats.favourites_count === 0) {
            hideContainer(container);
            return;
        }

        const tippyFactory = options.tippyFactory ?? (await loadDefaultTippyFactory());
        if (controller.signal.aborted || isDetached(container)) return;

        renderInteractions(container, raw, tippyFactory);
        showContainer(container);
    } catch (error) {
        if (isAbortError(error)) return;
        destroyActiveTippy();
        hideContainer(container);
        // 降级只留一条调试信息，不向用户刷红错
        console.debug('联邦互动加载失败，已隐藏该区块：', (error as Error)?.message ?? error);
    } finally {
        if (activeController === controller) activeController = null;
    }
}
