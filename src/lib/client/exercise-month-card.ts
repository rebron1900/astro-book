/**
 * 月度运动汇总卡的「查看全部 N 次运动明细」展开/收起。
 *
 * 用事件委托挂在 document 上：时间线滚动到底部会动态追加下一页的行，
 * 不需要在插入后重新给卡片绑事件；按钮是原生 <button>，键盘 Enter/Space
 * 与 aria-expanded / hidden 都走浏览器默认行为，点开不会把视口拉回顶部。
 * 由 List.astro 通过 onPageLoad 挂载，兼容 astro:page-load 与 View Transitions。
 */
export function initExerciseMonthCards(): (() => void) | void {
    if (!document.querySelector('[data-exercise-month-card]')) return;

    const onClick = (event: MouseEvent) => {
        const node = event.target;
        if (!(node instanceof Element)) return;
        const button = node.closest<HTMLButtonElement>('[data-em-toggle]');
        if (!button) return;
        const card = button.closest<HTMLElement>('[data-exercise-month-card]');
        const detailId = button.getAttribute('aria-controls');
        const detail = detailId
            ? card?.querySelector<HTMLElement>(`[data-em-detail]#${CSS.escape(detailId)}`) ?? null
            : card?.querySelector<HTMLElement>('[data-em-detail]') ?? null;
        if (!detail) return;
        const expanded = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!expanded));
        detail.hidden = expanded;
    };

    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
}
