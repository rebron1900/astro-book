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
    emptyReactionEntry,
    mergeServerCounts,
    parseMineStore,
    serializeMineStore,
    setReactionCount,
    toggleReaction,
    visibleReactionIds,
    type ReactionEmoji,
    type ReactionEntry
} from '../reactions';

const API_BASE = ((import.meta.env.PUBLIC_REACTIONS_API_BASE as string | undefined) ?? '').replace(/\/+$/, '') || REACTION_API_BASE;

interface Changed {
    id: string;
    delta: 1 | -1;
    justCreated: boolean;
}

interface PopoverTarget {
    rid: string;
    trigger: HTMLButtonElement;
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
    return REACTION_EMOJIS.find((item) => item.id === id) ?? { id, emoji: '✨', label: id, tint: '#6366f1' };
}

function reduceMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function initReactions(): (() => void) | void {
    if (typeof document === 'undefined') return;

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
    const checkCooldown = new WeakMap<Element, number>();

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
        const count = Math.max(0, Math.floor(Number(entry.counts[id]) || 0));
        const mine = Boolean(entry.mine[id]);
        const justCreated = Boolean(changed && changed.id === id && changed.justCreated);
        const pop = Boolean(changed && changed.id === id && changed.delta > 0);
        const rollClass = changed && changed.id === id ? (changed.delta > 0 ? ' is-roll-up' : ' is-roll-down') : '';

        const button = document.createElement('button');
        button.type = 'button';
        button.className = `rx-pill${mine ? ' is-mine' : ''}${justCreated ? ' is-enter' : ''}${pop ? ' is-pop' : ''}`;
        button.style.setProperty('--rx-tint', meta.tint);
        button.dataset.rxPill = rid;
        button.dataset.emojiId = id;
        button.setAttribute('aria-pressed', String(mine));
        button.title = `${meta.label}（点击切换）`;

        const emoji = document.createElement('span');
        emoji.className = 'rx-e';
        emoji.textContent = meta.emoji;
        const number = document.createElement('span');
        number.className = `rx-n${rollClass}`;
        number.textContent = String(count);
        button.append(emoji, number);
        return button;
    }

    function renderDock(rid: string, changed: Changed | null = null): void {
        const dock = dockOf(rid);
        if (!dock) return;
        const pills = dock.querySelector('.rx-pills');
        if (!pills) return;
        const entry = ensureEntry(rid);
        pills.replaceChildren(...visibleReactionIds(entry).map((id) => buildPill(rid, id, entry, changed)));
    }

    function renderAllDocks(): void {
        document.querySelectorAll<HTMLElement>('.rx-dock[data-rx-dock]').forEach((dock) => {
            const rid = dock.dataset.rxDock;
            if (rid) renderDock(rid);
        });
    }

    function renderPopoverContent(rid: string): void {
        const entry = ensureEntry(rid);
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
                button.textContent = meta.emoji;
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
        const top = placeTop ? rect.top - height - gap : rect.bottom + gap;
        let left = rect.right - width + 6;
        const maxLeft = window.innerWidth - width - 12;
        if (left > maxLeft) left = maxLeft;
        if (left < 12) left = 12;
        popover.dataset.placement = placeTop ? 'top' : 'bottom';
        popover.style.left = `${Math.round(left)}px`;
        popover.style.top = `${Math.round(top)}px`;
    }

    function closePopover(focusBack = false): void {
        if (!open) return;
        const target = open.trigger;
        popover.classList.remove('is-open');
        popover.inert = true;
        popover.setAttribute('aria-hidden', 'true');
        target.setAttribute('aria-expanded', 'false');
        target.closest('.rx-card')?.classList.remove('is-picker-open');
        open = null;
        if (focusBack && target.isConnected) target.focus();
    }

    function openPopover(rid: string, trigger: HTMLButtonElement): void {
        if (open && open.rid === rid && open.trigger === trigger) {
            closePopover();
            return;
        }
        closePopover();
        open = { rid, trigger };
        trigger.setAttribute('aria-expanded', 'true');
        trigger.closest('.rx-card')?.classList.add('is-picker-open');
        renderPopoverContent(rid);
        popover.inert = false;
        popover.removeAttribute('aria-hidden');
        popover.classList.add('is-open');
        positionPopover();
        // 键盘用户：面板挂在 body 末尾，Tab 不会自然走到这里，打开后直接把焦点送进第一项
        popover.querySelector<HTMLButtonElement>('.rx-opt')?.focus({ preventScroll: true });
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

    /** 已读完 / 已看完的封面 hover：飘出 ✓ 粒子（850ms 冷却，避免鼠标划过连发）。 */
    function burstCompleteChecks(wrap: Element): void {
        if (reduceMotion()) return;
        const now = Date.now();
        if (now - (checkCooldown.get(wrap) ?? 0) < 850) return;
        checkCooldown.set(wrap, now);

        const rect = wrap.getBoundingClientRect();
        const glyphs = ['✓', '✓', '✦', '✓', '✓'];
        glyphs.forEach((glyph, index) => {
            const particle = document.createElement('span');
            particle.className = 'rd-check-particle';
            particle.setAttribute('aria-hidden', 'true');
            particle.textContent = glyph;
            const frac = (index + 0.5) / glyphs.length;
            const startX = rect.left + rect.width * (0.12 + frac * 0.76);
            const startY = rect.top + (index % 2 === 0 ? 4 : 14);
            const dx = (frac - 0.5) * 34 + (Math.random() * 10 - 5);
            const dy = -(20 + Math.random() * 18);
            particle.style.left = `${startX.toFixed(1)}px`;
            particle.style.top = `${startY.toFixed(1)}px`;
            particle.style.fontSize = `${(glyph === '✦' ? 9 : 11 + Math.random() * 3).toFixed(1)}px`;
            particle.style.setProperty('--dx', `${dx.toFixed(1)}px`);
            particle.style.setProperty('--dy', `${dy.toFixed(1)}px`);
            particle.style.setProperty('--rot', `${(Math.random() * 32 - 16).toFixed(1)}deg`);
            particle.style.setProperty('--dur', `${Math.round(620 + Math.random() * 180)}ms`);
            particle.style.animationDelay = `${index * 45}ms`;
            document.body.appendChild(particle);
            window.setTimeout(() => particle.remove(), 950);
        });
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
                    const payload = (await response.json()) as { ok?: boolean; data?: Record<string, Record<string, number>> };
                    if (!payload?.ok || !payload.data) throw new Error('bad payload');
                    for (const rid of chunk) {
                        // 请求期间用户点过这张卡：服务端这份计数可能落后，丢掉不覆盖乐观值
                        if (seqOf(rid) !== snapshots.get(rid)) continue;
                        const entry = mergeServerCounts(ensureEntry(rid), payload.data[rid]);
                        store.set(rid, entry);
                        renderDock(rid);
                        if (open?.rid === rid) renderPopoverContent(rid);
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
        const snapshot: ReactionEntry = { counts: { ...before.counts }, mine: { ...before.mine } };
        const result = toggleReaction(before, emojiId);
        store.set(rid, result.entry);
        persist();

        renderDock(rid, {
            id: emojiId,
            delta: result.delta,
            justCreated: result.delta > 0 && !snapshot.counts[emojiId]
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
            const response = await fetch(`${API_BASE}/api/reactions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ rid, emoji: emojiId, op: result.op })
            });
            const payload = (await response.json().catch(() => null)) as
                | { ok?: boolean; data?: { count?: number } }
                | null;
            if (!response.ok || !payload?.ok) throw new Error(`POST ${response.status}`);
            if (seqOf(rid) === nextSeq) {
                const settled = setReactionCount(ensureEntry(rid), emojiId, payload.data?.count ?? 0);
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

    function onClick(event: MouseEvent): void {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        const trigger = target.closest<HTMLButtonElement>('[data-rx-trigger]');
        if (trigger) {
            event.preventDefault();
            const rid = trigger.dataset.rxTrigger;
            if (rid) openPopover(rid, trigger);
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
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const options = [...popover.querySelectorAll<HTMLButtonElement>('.rx-opt')];
        if (!options.length) return;
        const current = options.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const nextIndex = current < 0 ? (step > 0 ? 0 : options.length - 1) : (current + step + options.length) % options.length;
        event.preventDefault();
        options[nextIndex].focus();
    }

    function onScrollOrResize(): void {
        if (open) positionPopover();
    }

    function onMouseOver(event: MouseEvent): void {
        const target = event.target instanceof Element ? event.target : null;
        const card = target?.closest('.reading-card');
        // 已看完的观影卡不播 hover ✓ 粒子，仅保留给已读完的阅读卡
        if (!card || card.classList.contains('emby-card')) return;
        const from = event.relatedTarget;
        if (from instanceof Node && card.contains(from)) return;
        const wrap = card.querySelector('.rd-cover-wrap.is-complete');
        if (!wrap) return;
        burstCompleteChecks(wrap);
    }

    function bindNewDocks(): void {
        const fresh: string[] = [];
        document.querySelectorAll<HTMLElement>('.rx-dock[data-rx-dock]').forEach((dock) => {
            const rid = dock.dataset.rxDock;
            if (!rid || knownRids.has(rid)) return;
            knownRids.add(rid);
            ensureEntry(rid);
            renderDock(rid);
            fresh.push(rid);
        });
        if (fresh.length) void fetchCounts(fresh);
    }

    const onTimelineUpdated = (): void => bindNewDocks();

    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('mouseover', onMouseOver);
    window.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    window.addEventListener('timeline:updated', onTimelineUpdated);

    bindNewDocks();

    return () => {
        document.removeEventListener('click', onClick);
        document.removeEventListener('keydown', onKeydown);
        document.removeEventListener('mouseover', onMouseOver);
        window.removeEventListener('scroll', onScrollOrResize);
        window.removeEventListener('resize', onScrollOrResize);
        window.removeEventListener('timeline:updated', onTimelineUpdated);
        open = null;
        popover.remove();
        document.querySelectorAll('.rx-particle, .rd-check-particle').forEach((node) => node.remove());
    };
}
