import type { Instance } from 'tippy.js';
import { escapeHtml, prefersReducedMotion } from '../dom';
import { DEFAULT_DELAY, type ScopedTippyPool } from '../tippy';
import { attachScopedTips, bindTabGroup, parseJsonScript, shuffleArray } from './shared';

interface ExcerptEntry {
    content: string;
    bookTitle: string;
    chapter?: string;
    date: string;
}

function buildExcerptTip(el: HTMLElement): string {
    const content = el.dataset.excerptContent ?? '';
    const book = el.dataset.excerptBook ?? '';
    const chapter = el.dataset.excerptChapter ?? '';
    const metaParts = [book ? `《${book}》` : '', chapter].filter(Boolean);
    const metaHtml = metaParts.length
        ? `<div class="tside-excerpt-tip-meta">${escapeHtml(metaParts.join(' · '))}</div>`
        : '';
    return `<div class="tside-excerpt-tip"><div class="tside-excerpt-tip-body">“${escapeHtml(content)}”</div>${metaHtml}</div>`;
}

/** 阅读侧栏：提示浮层 + 3-Tab 书架/书摘切换 + 随手一摘随机抽卡与截断原文浮层。 */
export function initReadingSidebar(pool: ScopedTippyPool, signal: AbortSignal): () => void {
    let disposed = false;

    // 状态环 / 书房极值 / 近 12 月柱 / 书架 Tippy 提示
    attachScopedTips(pool, '[data-reading-tip]', {
        theme: 'auto',
        placement: 'top',
        delay: [0, 0],
        maxWidth: 260,
        appendTo: () => document.body,
        content: (ref: Element) => (ref as HTMLElement).dataset.readingTip ?? ''
    });

    const quoteInstances = new WeakMap<HTMLElement, Instance>();
    const syncAllReadingExcerpts = new Set<() => void>();

    document.querySelectorAll<HTMLElement>('[data-reading-excerpts]').forEach((section) => {
        const cards = Array.from(section.querySelectorAll<HTMLElement>('[data-reading-excerpt-card]'));
        const btn = section.querySelector<HTMLButtonElement>('[data-reading-excerpt-shuffle]');
        if (!cards.length) return;

        const excerptsPool = parseJsonScript<ExcerptEntry[]>(section, 'script[data-reading-excerpt-pool]');
        if (!excerptsPool?.length) return;

        const currentContents = new Set<string>();

        const syncExcerptTooltips = () => {
            if (disposed || section.hidden) return;
            cards.forEach((card) => {
                const quote = card.querySelector<HTMLElement>('[data-reading-excerpt-quote]');
                if (!quote) return;
                const truncated = quote.scrollHeight > quote.clientHeight + 1;
                quote.classList.toggle('is-truncated', truncated);
                const existing = quoteInstances.get(quote);
                if (truncated) {
                    quote.setAttribute('tabindex', '0');
                    if (existing && !existing.state.isDestroyed) {
                        existing.setContent(buildExcerptTip(quote));
                    } else {
                        const created = pool.createOne(quote, {
                            allowHTML: true,
                            interactive: true,
                            delay: DEFAULT_DELAY,
                            maxWidth: 300,
                            theme: 'auto',
                            placement: 'left',
                            appendTo: () => document.body,
                            content: (ref: Element) => buildExcerptTip(ref as HTMLElement),
                            onShow(instance) {
                                instance.setContent(buildExcerptTip(instance.reference as HTMLElement));
                            }
                        });
                        if (created) quoteInstances.set(quote, created);
                    }
                } else {
                    if (existing && !existing.state.isDestroyed) existing.destroy();
                    quoteInstances.delete(quote);
                    quote.removeAttribute('tabindex');
                }
            });
        };
        syncAllReadingExcerpts.add(syncExcerptTooltips);

        const pickBatch = (excludeCurrent: boolean): ExcerptEntry[] => {
            const fresh = excludeCurrent ? excerptsPool.filter((item) => !currentContents.has(item.content)) : excerptsPool;
            const source = shuffleArray(fresh.length >= cards.length ? fresh : excerptsPool);
            // 优先挑不同书目的书摘
            const chosen: ExcerptEntry[] = [];
            const usedBooks = new Set<string>();
            for (const item of source) {
                if (chosen.length >= cards.length) break;
                if (!usedBooks.has(item.bookTitle)) {
                    usedBooks.add(item.bookTitle);
                    chosen.push(item);
                }
            }
            for (const item of source) {
                if (chosen.length >= cards.length) break;
                if (!chosen.includes(item)) chosen.push(item);
            }
            return chosen;
        };

        const applyBatch = (chosen: ExcerptEntry[]) => {
            currentContents.clear();
            cards.forEach((card, idx) => {
                const item = chosen[idx];
                if (!item) return;
                currentContents.add(item.content);
                const quote = card.querySelector<HTMLElement>('[data-reading-excerpt-quote]');
                const bookEl = card.querySelector<HTMLElement>('[data-reading-excerpt-book]');
                if (quote) {
                    quote.textContent = `“${item.content}”`;
                    quote.dataset.excerptContent = item.content;
                    quote.dataset.excerptBook = item.bookTitle;
                    quote.dataset.excerptChapter = item.chapter ?? '';
                    quote.dataset.excerptDate = item.date;
                }
                if (bookEl) {
                    bookEl.textContent = `——《${item.bookTitle}》`;
                }
            });
            requestAnimationFrame(syncExcerptTooltips);
        };

        if (excerptsPool.length > cards.length) {
            applyBatch(pickBatch(false));
        } else {
            requestAnimationFrame(syncExcerptTooltips);
        }

        if (document.fonts?.ready) {
            document.fonts.ready.then(() => {
                if (!disposed) requestAnimationFrame(syncExcerptTooltips);
            }).catch(() => undefined);
        }

        if (btn && excerptsPool.length > cards.length) {
            btn.addEventListener(
                'click',
                () => {
                    if (!prefersReducedMotion()) {
                        btn.classList.remove('is-spinning');
                        void btn.offsetWidth;
                        btn.classList.add('is-spinning');
                    }
                    applyBatch(pickBatch(true));
                },
                { signal }
            );
        }
    });

    // 书架与书摘 3-Tab 弹簧切换（切到书摘面板后重算截断与 Tippy）
    document.querySelectorAll<HTMLElement>('[data-reading-prefs]').forEach((section) => {
        bindTabGroup(
            section,
            {
                tabListSelector: '[data-reading-tabs]',
                tabSelector: '[data-reading-tab]',
                getTabKey: (btn) => btn.dataset.readingTab,
                onSelect: (key) => {
                    if (key === 'excerpts') {
                        requestAnimationFrame(() => {
                            if (!disposed) syncAllReadingExcerpts.forEach((fn) => fn());
                        });
                    }
                }
            },
            signal
        );
    });

    return () => {
        disposed = true;
        syncAllReadingExcerpts.clear();
    };
}
