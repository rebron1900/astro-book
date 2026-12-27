import { clamp } from '../../utils/format';
import type { ScopedTippyPool } from '../tippy';
import { attachScopedTips, parseJsonScript } from './shared';

interface VitalPoint {
    date: string;
    fullDate: string;
    value: number;
    formatted: string;
    x: number;
    y: number;
}

interface VitalTab {
    key: string;
    label: string;
    latest: string;
    latestDate: string;
    deltaLabel?: string;
    deltaTone?: string;
    recent30Label: string;
    allAvgLabel: string;
    refLabel?: string;
    path: string;
    areaPath: string;
    refY?: number;
    points: VitalPoint[];
}

/** 健康侧栏：28 天状态/分布条 Tippy + 体征示波器（Tab 切换与曲线逐日悬停读数）。 */
export function initHealthSidebar(pool: ScopedTippyPool, signal: AbortSignal): void {
    attachScopedTips(pool, '[data-health-tip]', {
        theme: 'auto',
        placement: 'top',
        appendTo: () => document.body,
        content: (ref: Element) => (ref as HTMLElement).dataset.healthTip ?? ''
    });

    document.querySelectorAll<HTMLElement>('[data-health-scope]').forEach((scope) => {
        const tabs = parseJsonScript<VitalTab[]>(scope, 'script[data-health-vitals]');
        if (!tabs?.length) return;

        const byKey = new Map(tabs.map((t) => [t.key, t]));
        const tabListEl = scope.querySelector<HTMLElement>('[data-vital-tabs]');
        const tabBtns = Array.from(scope.querySelectorAll<HTMLButtonElement>('[data-vital-tab]'));
        const valEl = scope.querySelector<HTMLElement>('[data-vital-val]');
        const deltaEl = scope.querySelector<HTMLElement>('[data-vital-delta]');
        const dateEl = scope.querySelector<HTMLElement>('[data-vital-date]');
        const r30El = scope.querySelector<HTMLElement>('[data-vital-r30]');
        const allEl = scope.querySelector<HTMLElement>('[data-vital-all]');
        const refLabelEl = scope.querySelector<HTMLElement>('[data-vital-reflabel]');
        const chartEl = scope.querySelector<HTMLElement>('[data-vital-chart]');
        const refEl = scope.querySelector<SVGLineElement>('[data-vital-ref]');
        const cursorEl = scope.querySelector<SVGLineElement>('[data-vital-cursor]');
        const areaEl = scope.querySelector<SVGPathElement>('[data-vital-area]');
        const lineEl = scope.querySelector<SVGPathElement>('[data-vital-line]');
        const haloEl = scope.querySelector<SVGCircleElement>('[data-vital-halo]');
        const dotEl = scope.querySelector<SVGCircleElement>('[data-vital-dot]');

        let activeTab = tabs[0];
        let lastHoverIdx = -1;

        const setPointVisual = (pt: VitalPoint, showCursor: boolean) => {
            if (dotEl) {
                dotEl.setAttribute('cx', String(pt.x));
                dotEl.setAttribute('cy', String(pt.y));
            }
            if (haloEl) {
                haloEl.setAttribute('cx', String(pt.x));
                haloEl.setAttribute('cy', String(pt.y));
            }
            if (cursorEl) {
                cursorEl.setAttribute('x1', String(pt.x));
                cursorEl.setAttribute('x2', String(pt.x));
                cursorEl.classList.toggle('is-hidden', !showCursor);
            }
        };

        const restoreLatest = () => {
            lastHoverIdx = -1;
            const lastPt = activeTab.points[activeTab.points.length - 1];
            if (valEl) valEl.textContent = activeTab.latest;
            if (dateEl) dateEl.textContent = activeTab.latestDate;
            if (deltaEl) {
                if (activeTab.deltaLabel) {
                    deltaEl.textContent = activeTab.deltaLabel;
                    deltaEl.dataset.tone = activeTab.deltaTone ?? 'neutral';
                    deltaEl.classList.remove('is-hidden');
                } else {
                    deltaEl.classList.add('is-hidden');
                }
            }
            if (lastPt) setPointVisual(lastPt, false);
        };

        const selectTab = (key: string) => {
            const next = byKey.get(key);
            if (!next) return;
            activeTab = next;
            scope.dataset.metric = next.key;
            const activeIdx = tabBtns.findIndex((b) => b.dataset.vitalTab === next.key);
            if (tabListEl && activeIdx >= 0) {
                tabListEl.style.setProperty('--tab-idx', String(activeIdx));
            }
            tabBtns.forEach((b) => {
                const on = b.dataset.vitalTab === next.key;
                b.classList.toggle('is-active', on);
                b.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            if (r30El) r30El.textContent = next.recent30Label;
            if (allEl) allEl.textContent = next.allAvgLabel;
            if (refLabelEl) {
                refLabelEl.textContent = next.refLabel ?? '';
                refLabelEl.hidden = !next.refLabel;
            }
            if (refEl) {
                const hasRef = next.refY !== undefined;
                refEl.classList.toggle('is-hidden', !hasRef);
                if (hasRef) {
                    refEl.setAttribute('y1', String(next.refY));
                    refEl.setAttribute('y2', String(next.refY));
                }
            }
            if (areaEl) areaEl.setAttribute('d', next.areaPath);
            if (lineEl) lineEl.setAttribute('d', next.path);
            restoreLatest();
        };

        tabBtns.forEach((btn) => {
            btn.addEventListener(
                'click',
                () => {
                    if (btn.dataset.vitalTab) selectTab(btn.dataset.vitalTab);
                },
                { signal }
            );
        });

        if (chartEl) {
            const scrubAt = (clientX: number) => {
                const rect = chartEl.getBoundingClientRect();
                if (!rect.width || !activeTab.points.length) return;
                const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
                const idx = Math.round(ratio * (activeTab.points.length - 1));
                if (idx === lastHoverIdx) return;
                const pt = activeTab.points[idx];
                if (!pt) return;
                lastHoverIdx = idx;
                if (valEl) valEl.textContent = pt.formatted;
                if (dateEl) dateEl.textContent = pt.date;
                if (deltaEl) deltaEl.classList.add('is-hidden');
                setPointVisual(pt, true);
            };

            chartEl.addEventListener('pointermove', (e) => scrubAt(e.clientX), { signal });
            chartEl.addEventListener('pointerdown', (e) => scrubAt(e.clientX), { signal });
            chartEl.addEventListener('pointerleave', restoreLatest, { signal });
        }
    });
}
