/**
 * 运动页中间时间线的交互：选中某条记录 / 某个月份后派发 `exercise:select`，
 * 并和地图、统计面板双向同步（外部选中时高亮 + 滚动到对应位置）。
 *
 * DOM 结构沿用首页时间线的 ledger（月份一条 ledger-row，卡片区是 strava-cards 网格），
 * 这里只负责加状态类与事件，不往卡片里插按钮。
 */
import type { ExerciseHoverDetail, ExerciseScope, ExerciseSelectDetail } from '../exercise';
import { EXERCISE_HOVER_EVENT, EXERCISE_SELECT_EVENT, addDays, scopeKey, weekStartOf } from '../exercise';
import { scrollActiveFilterChip } from './filter-chips';

interface TimelineController {
    applyScope: (scope: ExerciseScope) => void;
    applySportFilter: (sport: string) => void;
    card: (id: string) => HTMLElement | undefined;
    cardByDate: (date: string) => HTMLElement | undefined;
    cardInRange: (start: string, end: string) => HTMLElement | undefined;
    monthRow: (key: string) => HTMLElement | undefined;
    /** 把更早的月份（内联 template 或外置片段）全部挂进来（选中旧记录 / 旧月份时用） */
    ensureAll: () => Promise<void>;
}

let controller: TimelineController | null = null;
let externalBound = false;
let moreCleanup: (() => void) | null = null;
/** 月份行的入场观察器：和首页时间线共用同一套 reveal-ready / is-visible 规则 */
let revealObserver: IntersectionObserver | null = null;
let revealDisabled = false;

function ensureRevealObserver(): IntersectionObserver | null {
    if (revealDisabled) return null;
    if (revealObserver) return revealObserver;
    if (typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        revealDisabled = true;
        return null;
    }
    revealObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                entry.target.classList.add('is-visible');
                revealObserver?.unobserve(entry.target);
            });
        },
        { rootMargin: '0px 0px -5% 0px', threshold: 0.05 }
    );
    return revealObserver;
}

function monthKeyOfScope(scope: ExerciseScope, cardMonth: Map<string, string>): string {
    if (scope.kind === 'month') return `${scope.year}-${String(scope.month).padStart(2, '0')}`;
    if (scope.kind === 'record') return cardMonth.get(scope.id) ?? '';
    return '';
}

function handleExternalSelect(event: Event) {
    const detail = (event as CustomEvent<ExerciseSelectDetail>).detail;
    if (!detail?.scope || detail.source === 'timeline' || !controller) return;
    const scope = detail.scope;
    const activeController = controller;
    activeController.applyScope(scope);

    const findTarget = (ctrl: TimelineController): HTMLElement | undefined => {
        if (scope.kind === 'record') return ctrl.card(scope.id);
        if (scope.kind === 'month') return ctrl.monthRow(`${scope.year}-${String(scope.month).padStart(2, '0')}`);
        if (scope.kind === 'day') return ctrl.cardByDate(scope.date);
        if (scope.kind === 'week') return ctrl.cardInRange(scope.date, addDays(weekStartOf(scope.date), 6));
        if (scope.kind === 'year') return ctrl.monthRow(`${scope.year}-12`);
        return undefined;
    };

    const block: ScrollLogicalPosition = scope.kind === 'year' ? 'start' : 'center';
    const immediate = findTarget(activeController);
    if (immediate) {
        immediate.scrollIntoView({ behavior: 'smooth', block });
        return;
    }

    // 更早的月份可能还在外置片段或 <template> 中：拉取/挂载后再滚动到目标
    void activeController.ensureAll().then(() => {
        if (controller !== activeController) return;
        findTarget(activeController)?.scrollIntoView({ behavior: 'smooth', block });
    });
}

function mountExerciseTimeline() {
    const root = document.querySelector<HTMLElement>('[data-exercise-timeline]');
    if (!root || root.dataset.bound === 'true') return;
    root.dataset.bound = 'true';

    let months: HTMLElement[] = [];
    let cards: HTMLElement[] = [];
    let cardMonth = new Map<string, string>();
    let currentSport = 'all';

    // 首屏只渲染最近几个月，更早的组在 <template> 里；滚到末尾时整体挂进来。
    // 每次挂载后重新收集节点并补入场观察，筛选 / 选中状态继续按新数组工作。
    const observeMonths = () => {
        const observer = ensureRevealObserver();
        months.forEach((row) => {
            if (row.dataset.revealReady) return;
            row.dataset.revealReady = 'true';
            if (!observer) {
                row.classList.add('is-visible');
                return;
            }
            row.classList.add('reveal-ready');
            observer.observe(row);
        });
    };

    const collect = () => {
        months = Array.from(root.querySelectorAll<HTMLElement>('.ex-month-row'));
        cards = Array.from(root.querySelectorAll<HTMLElement>('.strava-card[data-exercise-id]'));
        cardMonth = new Map();
        cards.forEach((card) => {
            const id = card.dataset.exerciseId;
            const section = card.closest<HTMLElement>('.ex-month-row');
            if (id && section?.dataset.monthKey) cardMonth.set(id, section.dataset.monthKey);
        });
        observeMonths();
    };
    collect();

    let scheduleMoreCheck = () => {};

    // 运动类型筛选器跟着地图一起吸顶，而且位于 Solid 岛内，随时可能被重新挂载：
    // 用 document 级事件委托，避免绑定到旧按钮节点上导致「有时候点了没反应」。
    const applySportFilter = (sport: string, checkMore = true) => {
        currentSport = sport;
        document.querySelectorAll<HTMLElement>('[data-exercise-filter] .filter-chip').forEach((chip) => {
            chip.classList.toggle('is-active', (chip.dataset.sport ?? 'all') === sport);
        });
        document.querySelectorAll<HTMLElement>('[data-exercise-filter] .filter-chips').forEach((container) => {
            scrollActiveFilterChip(container, { behavior: 'smooth' });
        });
        cards.forEach((card) => {
            const match = sport === 'all' || card.dataset.sport === sport;
            if (match) card.removeAttribute('hidden');
            else card.setAttribute('hidden', '');
        });
        months.forEach((row) => {
            const visible = Array.from(row.querySelectorAll<HTMLElement>('.strava-card')).some((card) => !card.hasAttribute('hidden'));
            if (visible) row.removeAttribute('hidden');
            else row.setAttribute('hidden', '');
        });
        if (checkMore) scheduleMoreCheck();
    };
    let currentScope: ExerciseScope = { kind: 'all' };
    try {
        currentScope = JSON.parse(root.dataset.initialScope || '{"kind":"all"}') as ExerciseScope;
    } catch {
        currentScope = { kind: 'all' };
    }

    const applyScope = (next: ExerciseScope) => {
        currentScope = next;
        root.dataset.scope = scopeKey(next);
        // 日/周范围没有「哪一个月」，用起始日期补出所属月份，方便定位
        const scopeDate = next.kind === 'day' || next.kind === 'week' ? next.date : '';
        const activeMonth = monthKeyOfScope(next, cardMonth) || (scopeDate ? scopeDate.slice(0, 7) : '');
        const activeRecordId = next.kind === 'record' ? next.id : '';
        const activeDate = next.kind === 'day' ? next.date : '';
        const weekRange = next.kind === 'week' ? [weekStartOf(next.date), addDays(weekStartOf(next.date), 6)] : null;

        months.forEach((row) => {
            row.classList.toggle('is-active', (row.dataset.monthKey ?? '') === activeMonth);
        });

        cards.forEach((card) => {
            const date = card.dataset.date ?? '';
            const active =
                (Boolean(activeRecordId) && card.dataset.exerciseId === activeRecordId) ||
                (Boolean(activeDate) && date === activeDate) ||
                (weekRange !== null && date >= weekRange[0] && date <= weekRange[1]);
            card.classList.toggle('is-active', active);
        });
    };

    const dispatch = (scope: ExerciseScope, source: ExerciseSelectDetail['source']) => {
        document.dispatchEvent(new CustomEvent<ExerciseSelectDetail>(EXERCISE_SELECT_EVENT, { detail: { scope, source } }));
    };

    const selectMonth = (key: string) => {
        const [year, month] = key.split('-').map(Number);
        const next: ExerciseScope = { kind: 'month', year, month };
        applyScope(next);
        dispatch(next, 'timeline');
    };

    const selectRecord = (id: string) => {
        const next: ExerciseScope = { kind: 'record', id };
        applyScope(next);
        dispatch(next, 'timeline');
    };

    const onRootClick = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;
        // 卡片标题 / ↗ 是外链，保持首页行为：直接打开 Strava
        if (target.closest('a')) return;

        const card = target.closest<HTMLElement>('.strava-card[data-exercise-id]');
        const id = card?.dataset.exerciseId;
        if (id) {
            event.preventDefault();
            selectRecord(id);
            return;
        }

        const row = target.closest<HTMLElement>('.ex-month-row');
        const key = row?.dataset.monthKey;
        if (key) selectMonth(key);
    };

    const onPointerOver = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        const card = target?.closest<HTMLElement>('.strava-card[data-exercise-id]');
        const id = card?.dataset.exerciseId;
        if (id) {
            document.dispatchEvent(new CustomEvent<ExerciseHoverDetail>(EXERCISE_HOVER_EVENT, { detail: { id } }));
        }
    };

    const onPointerOut = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        const card = target?.closest<HTMLElement>('.strava-card[data-exercise-id]');
        if (!card) return;
        const related = (event as MouseEvent & { relatedTarget?: Node | null }).relatedTarget as Node | null;
        if (related && card.contains(related)) return;
        document.dispatchEvent(new CustomEvent<ExerciseHoverDetail>(EXERCISE_HOVER_EVENT, { detail: { id: null } }));
    };

    const onFocusIn = (event: FocusEvent) => {
        const target = event.target as HTMLElement | null;
        const card = target?.closest<HTMLElement>('.strava-card[data-exercise-id]');
        const id = card?.dataset.exerciseId;
        if (id) {
            document.dispatchEvent(new CustomEvent<ExerciseHoverDetail>(EXERCISE_HOVER_EVENT, { detail: { id } }));
        }
    };

    root.addEventListener('click', onRootClick);
    root.addEventListener('mouseover', onPointerOver);
    root.addEventListener('mouseout', onPointerOut);
    root.addEventListener('focusin', onFocusIn);

    // 全量挂载：选中旧记录 / 旧月份或点击按钮时用，支持内联 <template> 与外置 /activity-history/ 片段。
    let allLoaded = false;
    let loadFailed = false;
    let loadedTemplate: HTMLTemplateElement | null = root.querySelector<HTMLTemplateElement>('[data-ex-more-template]');
    let historyPromise: Promise<HTMLTemplateElement | null> | null = null;
    const moreUrl = root.dataset.moreUrl || '';
    const initialMoreCount = Number.parseInt(root.dataset.moreCount ?? '0', 10) || 0;

    const finishMore = (more?: HTMLButtonElement | null) => {
        allLoaded = true;
        moreCleanup?.();
        moreCleanup = null;
        more?.remove();
        loadedTemplate?.remove();
        loadedTemplate = null;
    };

    const setButtonLabel = (more: HTMLButtonElement | null, text: string, disabled = false) => {
        if (!more) return;
        more.textContent = text;
        more.disabled = disabled;
    };

    const ensureHistoryTemplate = (showLoading = true): Promise<HTMLTemplateElement | null> => {
        if (allLoaded) return Promise.resolve(null);
        if (loadedTemplate) return Promise.resolve(loadedTemplate);
        if (!moreUrl || typeof fetch !== 'function') return Promise.resolve(null);
        if (historyPromise) return historyPromise;

        const more = root.querySelector<HTMLButtonElement>('[data-ex-more]');
        if (showLoading) setButtonLabel(more, '正在加载更早记录…', true);
        loadFailed = false;

        historyPromise = fetch(moreUrl, { credentials: 'same-origin' })
            .then(async (response) => {
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const html = await response.text();
                if (!root.isConnected) return null;
                const tpl = document.createElement('template');
                tpl.innerHTML = html;
                if (!tpl.content.children.length) throw new Error('empty history fragment');
                loadedTemplate = tpl;
                return tpl;
            })
            .catch(() => {
                if (root.isConnected) {
                    loadFailed = true;
                    const countText = initialMoreCount > 0 ? `（${initialMoreCount} 个月）` : '';
                    setButtonLabel(root.querySelector<HTMLButtonElement>('[data-ex-more]'), `加载失败，点击重试${countText}`, false);
                }
                return null;
            })
            .finally(() => {
                historyPromise = null;
            });

        return historyPromise;
    };

    const loadAll = async () => {
        if (allLoaded) return;
        const more = root.querySelector<HTMLButtonElement>('[data-ex-more]');
        const tpl = await ensureHistoryTemplate(true);
        if (!tpl || !root.isConnected || allLoaded) return;
        root.insertBefore(tpl.content, more ?? null);
        finishMore(more);
        collect();
        applyScope(currentScope);
        applySportFilter(currentSport, false);
    };

    controller = {
        applyScope,
        applySportFilter: (sport) => applySportFilter(sport, true),
        card: (id) => cards.find((item) => item.dataset.exerciseId === id),
        cardByDate: (date) => cards.find((item) => item.dataset.date === date),
        cardInRange: (start, end) => cards.find((item) => (item.dataset.date ?? '') >= start && (item.dataset.date ?? '') <= end),
        monthRow: (key) => months.find((item) => item.dataset.monthKey === key),
        ensureAll: loadAll
    };

    if (!externalBound) {
        externalBound = true;
        document.addEventListener(EXERCISE_SELECT_EVENT, handleExternalSelect);
        document.addEventListener('click', (event) => {
            const target = event.target as HTMLElement | null;
            const chip = target?.closest<HTMLElement>('[data-exercise-filter] .filter-chip');
            if (!chip || !controller) return;
            controller.applySportFilter(chip.dataset.sport ?? 'all');
        });
        document.addEventListener('astro:before-swap', () => {
            controller = null;
            moreCleanup?.();
            moreCleanup = null;
            revealObserver?.disconnect();
            revealObserver = null;
            revealDisabled = false;
        });
    }

    // 末尾的「加载更早」：进入视口附近就自动拉取并按 3 个月分批展开，按钮保留给键盘 / 失败重试 / 无 IO 环境。
    const setupMore = () => {
        const more = root.querySelector<HTMLButtonElement>('[data-ex-more]');
        if (!more || (!loadedTemplate && !moreUrl)) return;
        // 每次只挂 3 个月，用户停在底部时再补下一块：避免一次插入 7 千个节点造成长任务
        const CHUNK = 3;
        const LOAD_MARGIN_PX = 300;
        let checkRaf = 0;
        let io: IntersectionObserver | null = null;
        let ro: ResizeObserver | null = null;

        const cleanup = () => {
            if (checkRaf) {
                cancelAnimationFrame(checkRaf);
                checkRaf = 0;
            }
            io?.disconnect();
            io = null;
            ro?.disconnect();
            ro = null;
        };
        moreCleanup?.();
        moreCleanup = cleanup;

        const isMoreNearViewport = () => {
            if (allLoaded || !more.isConnected) return false;
            const rect = more.getBoundingClientRect();
            // 父级处于 display:none（如切换到足迹模式）时宽高为 0，不触发加载
            if (rect.width === 0 && rect.height === 0) return false;
            return rect.top < window.innerHeight + LOAD_MARGIN_PX;
        };

        // 统一推迟到下一帧再量位置：新挂载的 .ex-month-row 带 content-visibility:auto
        // （contain-intrinsic-size: auto 560px），同步量会把 1 张卡的月份算成 560px，
        // 误以为已经填满一屏而停载；等渲染解冻或 ResizeObserver 收到高度回缩后再补下一块。
        scheduleMoreCheck = () => {
            if (allLoaded || loadFailed || checkRaf) return;
            checkRaf = requestAnimationFrame(() => {
                checkRaf = 0;
                if (isMoreNearViewport()) void loadChunk();
            });
        };

        const loadChunk = async () => {
            if (allLoaded || loadFailed) return;
            const tpl = await ensureHistoryTemplate(true);
            if (!tpl || !root.isConnected || allLoaded) return;
            const nodes = Array.from(tpl.content.children).slice(0, CHUNK);
            if (!nodes.length) {
                finishMore(more);
                return;
            }
            const fragment = document.createDocumentFragment();
            nodes.forEach((node) => fragment.append(node));
            root.insertBefore(fragment, more);
            collect();
            applyScope(currentScope);
            applySportFilter(currentSport, false);
            const remaining = tpl.content.children.length;
            if (!remaining) {
                finishMore(more);
                return;
            }
            setButtonLabel(more, `加载更早的记录（${remaining} 个月）`, false);
            scheduleMoreCheck();
        };

        more.addEventListener('click', () => {
            loadFailed = false;
            void loadAll();
        });
        if ('IntersectionObserver' in window) {
            // 不 disconnect：每次按钮重新进入视口都要继续补下一块
            io = new IntersectionObserver(
                (entries) => {
                    if (!entries.some((entry) => entry.isIntersecting)) return;
                    scheduleMoreCheck();
                },
                { rootMargin: `${LOAD_MARGIN_PX}px 0px` }
            );
            io.observe(more);
        }
        if ('ResizeObserver' in window) {
            // 月份解除 content-visibility 占位高度回缩、或筛选导致列表变矮时，
            // 按钮可能一直处于 intersecting 状态不会再触发 IO，这里兜底续载。
            ro = new ResizeObserver(() => {
                scheduleMoreCheck();
            });
            ro.observe(root);
        }
    };
    setupMore();

    applyScope(currentScope);
    applySportFilter('all');
}

/** 页面加载 / Astro 路由切换后初始化（重复调用无副作用） */
export function initExerciseTimeline() {
    mountExerciseTimeline();
}

