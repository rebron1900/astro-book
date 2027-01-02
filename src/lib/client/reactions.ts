/**
 * 时间线 Reaction 客户端：批量取数、乐观更新、失败回滚、浮动表情面板、粒子、localStorage。
 *
 * 由 List.astro 通过 onPageLoad(initReactions) 挂载：
 * - `astro:page-load` 后重新扫描当前页卡片；`astro:before-swap` 清掉监听与浮层；
 * - 无限滚动新插入的卡片靠 `timeline:updated` 增量绑定，不重复绑同一张卡；
 * - 点击 / 键盘 / hover 都走 document 委托，换页后不用重建闭包。
 * 后端契约（已冻结）：GET /api/reactions?rids=a,b（≤40）；POST {rid,emoji(id),op}。
 */
import {
    REACTION_API_BASE,
    REACTION_EMOJIS,
    REACTION_STORE_KEY,
    chunkRids,
    cloneReactionEntry,
    displayReactionCount,
    dockReactionIds,
    emptyReactionEntry,
    mergeServerCounts,
    mergeServerFediLikes,
    parseMineStore,
    reactionEmojiMeta,
    reactionMinCardWidth,
    reactionStatsModel,
    reactionSummaryModel,
    serializeMineStore,
    setReactionCount,
    toggleReaction,
    type ReactionEmoji,
    type ReactionEntry
} from '../reactions';
import { afterTransition, isTabGlideActive } from './idle';

const API_BASE = ((import.meta.env.PUBLIC_REACTIONS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') || REACTION_API_BASE;

/** 汇总胶囊固定使用的中性双人轮廓线性图标（24 网格，与 ☺+ 同风格，13px 显示）。 */
const SUMMARY_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';

/** 当前网页上的 Reaction 实例清理函数；模块级保证同一时间只有一个。 */
let activeCleanup: (() => void) | null = null;

interface Changed {
    id: string;
    delta: 1 | -1;
    justCreated: boolean;
}

interface PopoverTarget {
    rid: string;
    trigger: HTMLButtonElement;
    mode: 'picker' | 'stats';
}

function readMineStore(): Record<string, Record<string, boolean>> {
    try {
        return parseMineStore(window.localStorage.getItem(REACTION_STORE_KEY));
    } catch {
        return {};
    }
}

function writeMineStore(entries: Map<string, ReactionEntry>): void {
    try {
        const object: Record<string, ReactionEntry> = {};
        entries.forEach((entry, rid) => {
            object[rid] = entry;
        });
        const payload = JSON.parse(serializeMineStore(object)) as Record<string, Record<string, boolean>>;
        // 本页只有当前页的卡片：其它页面/分页的 rid 从现有 localStorage 原样保留，
        // 不能因为在本页点了一下就把别处的「我点过」抹掉。
        const existing = parseMineStore(window.localStorage.getItem(REACTION_STORE_KEY));
        for (const [rid, mine] of Object.entries(existing)) {
            if (!entries.has(rid)) payload[rid] = mine;
        }
        window.localStorage.setItem(REACTION_STORE_KEY, JSON.stringify(payload));
    } catch {
        // 隐私模式下 localStorage 可能不可写：状态仍在本页内存里生效
    }
}

function emojiMeta(id: string): ReactionEmoji {
    return reactionEmojiMeta(id);
}

function mobileViewport(): boolean {
    return window.matchMedia('(max-width: 600px)').matches;
}

function reduceMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function initReactions(): (() => void) | void {
    if (typeof document === 'undefined') return;

    // 全站只保留一个实例：时间线（List.astro）和文章内页（PostAction.astro）都会调用，
    // ClientRouter 换页后旧模块的监听还在，若不清理会造成点击一次发两次 POST。
    activeCleanup?.();
    activeCleanup = null;

    const store = new Map<string, ReactionEntry>();
    const storedMine = readMineStore();
    const knownRids = new Set<string>();
    const fetchedRids = new Set<string>();
    const seq = new Map<string, number>();

    const popover = document.createElement('div');
    popover.className = 'rx-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', '选择反应');
    // 关闭态：内部 6 个按钮不可聚焦、对辅助技术隐藏（视觉上仍是 opacity:0）
    popover.inert = true;
    popover.setAttribute('aria-hidden', 'true');
    document.body.appendChild(popover);

    let open: PopoverTarget | null = null;
    let lastViewportWidth = window.innerWidth;

    const seqOf = (rid: string): number => seq.get(rid) ?? 0;

    function ensureEntry(rid: string): ReactionEntry {
        let entry = store.get(rid);
        if (!entry) {
            entry = emptyReactionEntry();
            const mine = storedMine[rid];
            if (mine) {
                entry.mine = { ...mine };
                // 后端暂时取不到计数时，至少把「本浏览器点过」显示成 1，刷新后状态不丢
                for (const id of Object.keys(mine)) {
                    if (mine[id]) entry.counts[id] = 1;
                }
            }
            store.set(rid, entry);
        }
        return entry;
    }

    function dockOf(rid: string): HTMLElement | null {
        return document.querySelector<HTMLElement>(`.rx-dock[data-rx-dock="${rid}"]`);
    }

    function persist(): void {
        writeMineStore(store);
    }

    /* ---------------------------- 渲染 ---------------------------- */

    function buildPill(rid: string, id: string, entry: ReactionEntry, changed: Changed | null): HTMLButtonElement {
        const meta = emojiMeta(id);
        const count = displayReactionCount(entry, id);
        const mine = Boolean(entry.mine[id]);
        const justCreated = Boolean(changed && changed.id === id && changed.justCreated);
        const pop = Boolean(changed && changed.id === id && changed.delta > 0);
        const rollClass = changed && changed.id === id ? (changed.delta > 0 ? ' is-roll-up' : ' is-roll-down') : '';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = `rx-pill${mine ? ' is-mine' : ''}${count === 0 ? ' is-zero' : ''}${justCreated ? ' is-enter' : ''}${pop ? ' is-pop' : ''}`;
        button.style.setProperty('--rx-tint', meta.tint);
        button.dataset.rxPill = rid;
        button.dataset.emojiId = id;
        button.setAttribute('aria-pressed', String(mine));
        button.title = mine ? `${meta.label}（点击取消）` : `${meta.label}（每人限一种，点击切换）`;

        const emoji = document.createElement('span');
        emoji.className = 'rx-e';
        emoji.textContent = meta.emoji;
        const number = document.createElement('span');
        number.className = `rx-n${count === 0 ? ' is-zero' : ''}${rollClass}`;
        number.textContent = String(count);
        button.append(emoji, number);
        return button;
    }

    function renderDock(rid: string, changed: Changed | null = null, syncWidth = true): void {
        const dock = dockOf(rid);
        if (!dock) return;
        const pills = dock.querySelector('.rx-pills');
        if (!pills) return;
        const entry = ensureEntry(rid);
        const flat = dock.dataset.rxFlat === 'true';
        // 平铺变体每次点击都会重建 6 个按钮，键盘触发后把焦点还给同一颗胶囊；
        // 角标变体保持原行为不变。
        const active = document.activeElement;
        const keepFocus =
            flat && active instanceof HTMLElement && pills.contains(active)
                ? (active.closest<HTMLElement>('[data-rx-pill]')?.dataset.emojiId ?? null)
                : null;
        pills.replaceChildren(...dockReactionIds(entry, flat).map((id) => buildPill(rid, id, entry, changed)));
        const summary = dock.querySelector<HTMLButtonElement>('[data-rx-summary]');
        if (summary) {
            const model = reactionSummaryModel(entry);
            summary.hidden = model.total === 0;
            const sig = String(model.total);
            if (summary.dataset.sig !== sig) {
                summary.dataset.sig = sig;
                const iconWrap = document.createElement('span');
                iconWrap.className = 'rx-summary-icon';
                iconWrap.setAttribute('aria-hidden', 'true');
                iconWrap.innerHTML = SUMMARY_ICON_SVG;
                const number = document.createElement('span');
                number.className = 'rx-summary-n';
                number.textContent = String(model.total);
                number.setAttribute('aria-hidden', 'true');
                summary.replaceChildren(iconWrap, number);
            }
            const label = `查看互动列表，共 ${model.total} 次反应`;
            summary.setAttribute('aria-label', label);
            summary.title = label;
        }
        if (syncWidth) syncCardMinWidth(dock, flat);
        const heartCount = String(displayReactionCount(entry, 'heart'));
        document.querySelectorAll<HTMLElement>(`[data-rx-heart-count="${rid}"]`).forEach((node) => {
            node.textContent = heartCount;
        });
        if (keepFocus) {
            pills
                .querySelector<HTMLElement>(`.rx-pill[data-rx-pill="${rid}"][data-emoji-id="${keepFocus}"]`)
                ?.focus({ preventScroll: true });
        }
    }

    function syncCardMinWidth(dock: HTMLElement, flat = dock.dataset.rxFlat === 'true'): void {
        if (flat || dock.classList.contains('rx-dock--inline')) return;
        const card = dock.closest<HTMLElement>('.rx-card');
        if (!card) return;
        const pills = dock.querySelector<HTMLElement>('.rx-pills');
        // offsetWidth 取布局宽度，不受新胶囊入场 scale 动画影响
        const isMobile = mobileViewport();
        let summaryWidth = 0;
        if (isMobile) {
            const summary = dock.querySelector<HTMLButtonElement>('[data-rx-summary]');
            // 手机端汇总胶囊 total>0 时常显，offsetWidth 即真实布局宽度（含 padding 与 border）
            if (summary && !summary.hidden) summaryWidth = Math.max(summary.offsetWidth, summary.scrollWidth);
        }
        const px = reactionMinCardWidth(pills?.offsetWidth ?? 0, isMobile, summaryWidth);
        const value = px > 0 ? `min(${px}px, 100%)` : '';
        if (card.style.minInlineSize !== value) card.style.minInlineSize = value;
        const bubble = card.querySelector<HTMLElement>(':scope > .memo-block');
        if (bubble && bubble.style.minInlineSize !== value) bubble.style.minInlineSize = value;
    }

    function syncAllCardMinWidths(): void {
        // 两阶段读写分离：先批量测量 offsetWidth，再批量写入 minInlineSize，避免逐卡强制重排
        const isMobile = mobileViewport();
        const updates: Array<{ card: HTMLElement; bubble: HTMLElement | null; value: string }> = [];
        document.querySelectorAll<HTMLElement>('.rx-dock[data-rx-dock]').forEach((dock) => {
            if (dock.dataset.rxFlat === 'true' || dock.classList.contains('rx-dock--inline')) return;
            const card = dock.closest<HTMLElement>('.rx-card');
            if (!card) return;
            const pills = dock.querySelector<HTMLElement>('.rx-pills');
            let summaryWidth = 0;
            if (isMobile) {
                const summary = dock.querySelector<HTMLButtonElement>('[data-rx-summary]');
                if (summary && !summary.hidden) summaryWidth = Math.max(summary.offsetWidth, summary.scrollWidth);
            }
            const px = reactionMinCardWidth(pills?.offsetWidth ?? 0, isMobile, summaryWidth);
            const value = px > 0 ? `min(${px}px, 100%)` : '';
            updates.push({ card, bubble: card.querySelector<HTMLElement>(':scope > .memo-block'), value });
        });
        for (const { card, bubble, value } of updates) {
            if (card.style.minInlineSize !== value) card.style.minInlineSize = value;
            if (bubble && bubble.style.minInlineSize !== value) bubble.style.minInlineSize = value;
        }
    }

    function renderAllDocks(): void {
        document.querySelectorAll<HTMLElement>('.rx-dock[data-rx-dock]').forEach((dock) => {
            const rid = dock.dataset.rxDock;
            if (rid) renderDock(rid);
        });
    }

    function renderPopoverContent(rid: string): void {
        const entry = ensureEntry(rid);
        const statsMode = open?.mode === 'stats';
        popover.classList.toggle('is-stats', statsMode);
        popover.setAttribute('aria-label', statsMode ? '表情反应统计' : '选择反应');

        if (statsMode) {
            const stats = reactionStatsModel(entry);

            const head = document.createElement('div');
            head.className = 'rx-stats-head';
            const title = document.createElement('span');
            title.className = 'rx-stats-title';
            title.textContent = '表情反应';
            const total = document.createElement('span');
            total.className = 'rx-stats-total';
            total.textContent = stats.total > 0 ? `共 ${stats.total} 次` : '还没有反应';
            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'rx-stats-close';
            closeBtn.dataset.rxClose = 'true';
            closeBtn.setAttribute('aria-label', '关闭反应统计');
            closeBtn.textContent = '×';
            head.append(title, total, closeBtn);

            const grid = document.createElement('div');
            grid.className = 'rx-stats-grid';
            grid.append(
                ...stats.items.map((item) => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = `rx-stat${item.mine ? ' is-mine' : ''}`;
                    button.style.setProperty('--rx-tint', item.tint);
                    button.dataset.rxOpt = item.id;
                    button.setAttribute('aria-pressed', String(item.mine));
                    button.setAttribute('aria-label', `${item.label}，当前 ${item.count} 次`);

                    const emojiSpan = document.createElement('span');
                    emojiSpan.className = 'rx-stat-e';
                    emojiSpan.textContent = item.emoji;

                    const textSpan = document.createElement('span');
                    textSpan.className = 'rx-stat-text';
                    textSpan.textContent = `${item.count}人${item.label}`;

                    button.append(emojiSpan, textSpan);
                    return button;
                })
            );

            const tip = document.createElement('div');
            tip.className = 'rx-stats-tip';
            tip.textContent = '每人限选一种，点其它表情切换、再点取消';

            popover.replaceChildren(head, grid, tip);
            return;
        }

        popover.replaceChildren(
            ...REACTION_EMOJIS.map((meta) => {
                const mine = Boolean(entry.mine[meta.id]);
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `rx-opt${mine ? ' is-mine' : ''}`;
                button.style.setProperty('--rx-tint', meta.tint);
                button.dataset.rxOpt = meta.id;
                button.dataset.label = meta.label;
                button.setAttribute('aria-pressed', String(mine));
                button.setAttribute('aria-label', meta.label);
                const emojiSpan = document.createElement('span');
                emojiSpan.className = 'rx-opt-emoji';
                emojiSpan.textContent = meta.emoji;
                button.appendChild(emojiSpan);
                return button;
            })
        );
    }

    function positionPopover(): void {
        if (!open || !popover.classList.contains('is-open')) return;
        const rect = open.trigger.getBoundingClientRect();
        const width = popover.offsetWidth || REACTION_EMOJIS.length * 32 + 12;
        const height = popover.offsetHeight || 40;
        const gap = 8;
        const placeTop = rect.top - height - gap >= 12;
        const rawTop = placeTop ? rect.top - height - gap : rect.bottom + gap;
        const maxTop = Math.max(12, window.innerHeight - height - 12);
        const top = Math.min(Math.max(rawTop, 12), maxTop);
        let left = rect.right - width + 6;
        const maxLeft = Math.max(12, window.innerWidth - width - 12);
        if (left > maxLeft) left = maxLeft;
        if (left < 12) left = 12;
        popover.dataset.placement = placeTop ? 'top' : 'bottom';
        popover.style.left = `${Math.round(left)}px`;
        popover.style.top = `${Math.round(top)}px`;
    }

    function closePopover(focusBack = false, keepCardActive = false): void {
        if (!open) return;
        const target = open.trigger;
        popover.classList.remove('is-open');
        popover.inert = true;
        popover.setAttribute('aria-hidden', 'true');
        target.setAttribute('aria-expanded', 'false');
        const card = target.closest('.rx-card');
        card?.querySelectorAll<HTMLElement>('[data-rx-trigger][aria-expanded="true"], [data-rx-summary][aria-expanded="true"]').forEach(
            (node) => node.setAttribute('aria-expanded', 'false')
        );
        card?.classList.remove('is-picker-open');
        if (!focusBack && !keepCardActive) card?.classList.remove('is-rx-active');
        open = null;
        if (focusBack && target.isConnected) target.focus();
    }

    function openPopover(rid: string, trigger: HTMLButtonElement, mode: 'picker' | 'stats'): void {
        if (open && open.rid === rid && open.trigger === trigger && open.mode === mode) {
            closePopover(false, true);
            return;
        }
        if (open) closePopover(false, true);
        open = { rid, trigger, mode };
        trigger.setAttribute('aria-expanded', 'true');
        const card = trigger.closest('.rx-card');
        card?.classList.add('is-picker-open');
        if (mobileViewport()) card?.classList.add('is-rx-active');
        renderPopoverContent(rid);
        popover.inert = false;
        popover.removeAttribute('aria-hidden');
        popover.classList.add('is-open');
        positionPopover();
        // 键盘用户：面板挂在 body 末尾，Tab 不会自然走到这里，打开后直接把焦点送进第一项
        popover.querySelector<HTMLButtonElement>('[data-rx-opt]')?.focus({ preventScroll: true });
    }

    /* ---------------------------- 粒子 ---------------------------- */

    function burstAt(anchor: Element | null, emoji: string): void {
        if (reduceMotion() || !anchor) return;
        const rect = anchor.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const count = 7;
        for (let index = 0; index < count; index += 1) {
            const particle = document.createElement('span');
            particle.className = 'rx-particle';
            particle.setAttribute('aria-hidden', 'true');
            particle.textContent = emoji;
            const spread = -155 + (130 / (count - 1)) * index + (Math.random() * 18 - 9);
            const rad = (spread * Math.PI) / 180;
            const distance = 28 + Math.random() * 24;
            particle.style.left = `${cx}px`;
            particle.style.top = `${cy}px`;
            particle.style.fontSize = `${(11 + Math.random() * 5).toFixed(1)}px`;
            particle.style.setProperty('--dx', `${(Math.cos(rad) * distance).toFixed(1)}px`);
            particle.style.setProperty('--dy', `${(Math.sin(rad) * distance - 10).toFixed(1)}px`);
            particle.style.setProperty('--rot', `${(Math.random() * 76 - 38).toFixed(1)}deg`);
            particle.style.setProperty('--dur', `${Math.round(560 + Math.random() * 150)}ms`);
            document.body.appendChild(particle);
            window.setTimeout(() => particle.remove(), 760);
        }
    }

    /* ---------------------------- 网络 ---------------------------- */

    async function fetchCounts(rids: string[]): Promise<void> {
        const targets = [...new Set(rids)].filter((rid) => rid && !fetchedRids.has(rid));
        if (!targets.length) return;
        targets.forEach((rid) => fetchedRids.add(rid));

        const snapshots = new Map(targets.map((rid) => [rid, seqOf(rid)]));

        await Promise.all(
            chunkRids(targets).map(async (chunk) => {
                try {
                    const response = await fetch(`${API_BASE}/api/reactions?rids=${encodeURIComponent(chunk.join(','))}`, {
                        headers: { accept: 'application/json' }
                    });
                    if (!response.ok) throw new Error(`GET ${response.status}`);
                    const payload = (await response.json()) as {
                        ok?: boolean;
                        data?: Record<string, Record<string, number>>;
                        fediLikes?: Record<string, unknown>;
                    };
                    if (!payload?.ok || !payload.data) throw new Error('bad payload');
                    for (const rid of chunk) {
                        if (seqOf(rid) !== snapshots.get(rid)) {
                            // 请求期间用户点过：本地计数不覆盖乐观值，但联邦点赞与本地点击无关，单独合并防丢
                            const next = mergeServerFediLikes(ensureEntry(rid), payload.fediLikes?.[rid]);
                            store.set(rid, next);
                            renderDock(rid);
                            if (open?.rid === rid) {
                                renderPopoverContent(rid);
                                positionPopover();
                            }
                            continue;
                        }
                        const merged = mergeServerCounts(ensureEntry(rid), payload.data[rid]);
                        const entry = mergeServerFediLikes(merged, payload.fediLikes?.[rid]);
                        store.set(rid, entry);
                        renderDock(rid);
                        if (open?.rid === rid) {
                            renderPopoverContent(rid);
                            positionPopover();
                        }
                    }
                } catch {
                    // 后端短时 500 / 断网：保留本地状态，下次插入新卡片或换页时再取
                    chunk.forEach((rid) => {
                        if (seqOf(rid) === snapshots.get(rid)) fetchedRids.delete(rid);
                    });
                }
            })
        );
    }

    async function toggle(rid: string, emojiId: string, anchor: Element | null): Promise<void> {
        const nextSeq = seqOf(rid) + 1;
        seq.set(rid, nextSeq);
        const before = ensureEntry(rid);
        const snapshot: ReactionEntry = cloneReactionEntry(before);
        const result = toggleReaction(before, emojiId);
        store.set(rid, result.entry);
        persist();

        renderDock(rid, {
            id: emojiId,
            delta: result.delta,
            justCreated: result.delta > 0 && displayReactionCount(snapshot, emojiId) === 0
        });
        if (open?.rid === rid) {
            renderPopoverContent(rid);
            positionPopover();
        }
        if (result.delta > 0) {
            const pill = document.querySelector(`.rx-pill[data-rx-pill="${rid}"][data-emoji-id="${emojiId}"]`);
            burstAt(pill ?? anchor, emojiMeta(emojiId).emoji);
        }

        try {
            // 切换表情时会并发发出 remove(旧) + add(新)；后端计数按表情独立原子增减，互不干扰。
            // 任一笔失败都抛错走整体快照回滚，避免只加不减导致计数虚高。
            const settledCounts = await Promise.all(
                result.ops.map(async (op) => {
                    const response = await fetch(`${API_BASE}/api/reactions`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', accept: 'application/json' },
                        body: JSON.stringify({ rid, emoji: op.emoji, op: op.op })
                    });
                    const payload = (await response.json().catch(() => null)) as
                        | { ok?: boolean; data?: { count?: number } }
                        | null;
                    if (!response.ok || !payload?.ok) throw new Error(`POST ${response.status}`);
                    return { emoji: op.emoji, count: payload.data?.count ?? 0 };
                })
            );
            if (seqOf(rid) === nextSeq) {
                let settled = ensureEntry(rid);
                for (const item of settledCounts) {
                    settled = setReactionCount(settled, item.emoji, item.count);
                }
                store.set(rid, settled);
                renderDock(rid);
                if (open?.rid === rid) renderPopoverContent(rid);
                persist();
            }
        } catch {
            // 乐观更新失败：回到点击前的快照（期间又有新点击就不回滚，交给后一次请求）
            if (seqOf(rid) === nextSeq) {
                store.set(rid, snapshot);
                renderDock(rid);
                if (open?.rid === rid) renderPopoverContent(rid);
                persist();
            }
        }
    }

    /* ---------------------------- 事件 ---------------------------- */

    function clearCardActivation(except?: Element | null): void {
        document.querySelectorAll<HTMLElement>('.rx-card.is-rx-active').forEach((node) => {
            if (!except || node !== except) node.classList.remove('is-rx-active');
        });
    }

    function onClick(event: MouseEvent): void {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        // 手机端「激活卡片」：点卡片非交互区域切换激活（露出汇总胶囊与 ☺+），点别处或别的卡片取消激活。
        if (mobileViewport()) {
            const card = target.closest<HTMLElement>('.rx-card');
            if (card && !target.closest('.rx-dock--inline') && !target.closest('.rx-popover')) {
                if (target.closest('[data-rx-trigger], [data-rx-summary]')) {
                    clearCardActivation(card);
                    card.classList.add('is-rx-active');
                } else if (!target.closest('a, button, input, textarea, select, summary, label')) {
                    const next = !card.classList.contains('is-rx-active');
                    clearCardActivation();
                    card.classList.toggle('is-rx-active', next);
                }
            } else if (!target.closest('.rx-popover')) {
                clearCardActivation();
            }
        }

        const summaryBtn = target.closest<HTMLButtonElement>('[data-rx-summary]');
        if (summaryBtn) {
            event.preventDefault();
            const rid = summaryBtn.dataset.rxSummary;
            if (rid) openPopover(rid, summaryBtn, 'stats');
            return;
        }

        const trigger = target.closest<HTMLButtonElement>('[data-rx-trigger]');
        if (trigger) {
            event.preventDefault();
            const rid = trigger.dataset.rxTrigger;
            if (rid) openPopover(rid, trigger, 'picker');
            return;
        }

        const pill = target.closest<HTMLElement>('[data-rx-pill]');
        if (pill) {
            event.preventDefault();
            const rid = pill.dataset.rxPill;
            const emojiId = pill.dataset.emojiId;
            if (rid && emojiId) void toggle(rid, emojiId, pill);
            return;
        }

        if (target.closest('[data-rx-close]')) {
            event.preventDefault();
            closePopover();
            return;
        }

        const option = target.closest<HTMLElement>('[data-rx-opt]');
        if (option && open) {
            event.preventDefault();
            const emojiId = option.dataset.rxOpt;
            if (emojiId) void toggle(open.rid, emojiId, option);
            return;
        }

        if (!target.closest('.rx-popover')) closePopover();
    }

    function onKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            if (open) {
                event.preventDefault();
                closePopover(true);
            }
            return;
        }
        if (!open) return;
        const isHorizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        const isVertical = popover.classList.contains('is-stats') && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
        if (!isHorizontal && !isVertical) return;
        const options = [...popover.querySelectorAll<HTMLButtonElement>('[data-rx-opt]')];
        if (!options.length) return;
        const current = options.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const stride = isVertical ? 3 : 1;
        const nextIndex =
            current < 0
                ? (step > 0 ? 0 : options.length - 1)
                : (current + step * stride + options.length * 2) % options.length;
        event.preventDefault();
        options[nextIndex].focus();
    }

    function onScrollOrResize(): void {
        if (window.innerWidth !== lastViewportWidth) {
            lastViewportWidth = window.innerWidth;
            syncAllCardMinWidths();
        }
        if (!open) return;
        if (open.mode === 'stats' && !mobileViewport()) {
            closePopover();
            return;
        }
        positionPopover();
    }

    function bindNewDocks(): void {
        const fresh: string[] = [];
        document.querySelectorAll<HTMLElement>('.rx-dock[data-rx-dock]').forEach((dock) => {
            const rid = dock.dataset.rxDock;
            if (!rid || knownRids.has(rid)) return;
            knownRids.add(rid);
            ensureEntry(rid);
            renderDock(rid, null, false);
            fresh.push(rid);
        });
        if (fresh.length) {
            syncAllCardMinWidths();
            void fetchCounts(fresh);
        }
    }

    const onTimelineUpdated = (): void => bindNewDocks();

    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeydown);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    window.addEventListener('timeline:updated', onTimelineUpdated);

    let cancelInitialBind: (() => void) | null = null;
    if (isTabGlideActive()) {
        cancelInitialBind = afterTransition(() => {
            cancelInitialBind = null;
            bindNewDocks();
            document.fonts?.ready.then(() => syncAllCardMinWidths()).catch(() => {});
        });
    } else {
        bindNewDocks();
        document.fonts?.ready.then(() => syncAllCardMinWidths()).catch(() => {});
    }

    const cleanup = () => {
        cancelInitialBind?.();
        cancelInitialBind = null;
        document.removeEventListener('click', onClick);
        document.removeEventListener('keydown', onKeydown);
        window.removeEventListener('scroll', onScrollOrResize);
        window.removeEventListener('resize', onScrollOrResize);
        window.removeEventListener('timeline:updated', onTimelineUpdated);
        open = null;
        popover.remove();
        document.querySelectorAll('.rx-particle').forEach((node) => node.remove());
        if (activeCleanup === cleanup) activeCleanup = null;
    };
    activeCleanup = cleanup;
    return cleanup;
}
