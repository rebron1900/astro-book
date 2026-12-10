/**
 * 花园笔记的点赞 / 浏览量。
 *
 * 和博客文章共用 `less` 的 `site-stats` 接口（同一个 page key 规则，历史数据无缝衔接）：
 *
 * - 浏览量：本浏览器首次访问 POST /api/stats { op: 'pv' }，成功后写 localStorage；
 *   请求失败不写标记，下次访问还能重试。之后访问只 GET，不重复计数。
 * - 点赞：按本地当前状态 POST like / unlike，数字与服务端返回的 likes 同步。
 *
 * 结构约定见 GardenNoteView.astro：`[data-garden-stats]` 里放
 * `[data-garden-like]`、`[data-garden-likes]`、`[data-garden-views]`。
 * 悬浮预览里的同名结构不参与统计（`.garden-popover` 内的一律忽略）。
 */
import cocoMessage from '../coco-message';
import {
    clearLikedLocally,
    fetchPageStats,
    hasCountedPvLocally,
    hasLikedLocally,
    markLikedLocally,
    markPvCountedLocally,
    normalizePageKey,
    recordPagePv,
    togglePageLike
} from '../site-stats';
import { onPageLoad } from './mount';

export function bindGardenNoteStats(): void {
    onPageLoad(() => {
        // 悬浮预览里可能也会带统计结构，只认正文里那一份，预览不能触发计数
        const root = [...document.querySelectorAll<HTMLElement>('[data-garden-stats]')].find(
            (node) => !node.closest('.garden-popover')
        );
        if (!root) return;

        let disposed = false;

        const likeButton = root.querySelector<HTMLButtonElement>('[data-garden-like]');
        const likeCount = root.querySelector<HTMLElement>('[data-garden-likes]');
        const viewCount = root.querySelector<HTMLElement>('[data-garden-views]');

        const pageKey = normalizePageKey();

        let liked = hasLikedLocally(pageKey);
        let voting = false;
        let votedInThisView = false;

        const notify = (kind: 'success' | 'info' | 'error', text: string) => {
            cocoMessage.insertCSS();
            cocoMessage[kind](text);
        };

        const setActive = (active: boolean) => {
            likeButton?.classList.toggle('active', active);
            likeButton?.setAttribute('aria-pressed', String(active));
        };

        setActive(liked);

        const setViews = (pv: number) => {
            if (viewCount) viewCount.textContent = pv > 0 ? String(pv) : '—';
        };

        const load = async (): Promise<void> => {
            try {
                let stats;
                if (hasCountedPvLocally(pageKey)) {
                    stats = await fetchPageStats(pageKey);
                } else {
                    stats = await recordPagePv(pageKey);
                    // 请求成功后立刻写标记：同一浏览器同一页面只贡献一次 PV
                    markPvCountedLocally(pageKey);
                }
                if (disposed || !root.isConnected) return;

                setViews(stats.pv);
                // 用户刚点过赞时别用慢请求把数字盖回旧值
                if (likeCount && !votedInThisView) likeCount.textContent = String(stats.likes);
            } catch {
                // 网络错误：浏览量先留空；PV 未标记，下次访问会重试
            }
        };

        const handleLike = async () => {
            if (disposed || voting) return;

            voting = true;
            likeButton?.setAttribute('aria-busy', 'true');

            try {
                const stats = await togglePageLike(pageKey, liked);
                if (disposed || !root.isConnected) return;

                votedInThisView = true;
                liked = Boolean(stats.liked);
                setActive(liked);
                setViews(stats.pv);
                if (likeCount) likeCount.textContent = String(stats.likes);

                if (liked) {
                    markLikedLocally(pageKey);
                    notify('success', '点赞成功，谢谢你的 ❤️');
                } else {
                    clearLikedLocally(pageKey);
                    notify('info', '已取消点赞');
                }
            } catch (error) {
                console.error('Site stats like failed:', error);
                notify('error', '点赞失败，请稍后再试');
            } finally {
                voting = false;
                likeButton?.removeAttribute('aria-busy');
            }
        };

        likeButton?.addEventListener('click', handleLike);

        void load();

        return () => {
            disposed = true;
            likeButton?.removeEventListener('click', handleLike);
        };
    });
}
