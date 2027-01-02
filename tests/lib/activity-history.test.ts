import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe('/activity/ 历史模板外置与按需加载', () => {
    it('ExerciseTimeline.astro 移除内联 template 并暴露 data-more-url，activity-history.astro 启用 partial', () => {
        const timeline = readFileSync('src/components/islands/ExerciseTimeline.astro', 'utf8');
        expect(timeline).not.toContain('<template data-ex-more-template>');
        expect(timeline).toContain('data-more-url');
        expect(timeline).toContain('ACTIVITY_HISTORY_URL');
        expect(timeline).toContain('ACTIVITY_INITIAL_MONTHS');

        const fragment = readFileSync('src/pages/activity-history.astro', 'utf8');
        expect(fragment).toContain('export const partial = true;');
        expect(fragment).toContain('ExerciseMonthGroup');
        expect(fragment).toContain('ACTIVITY_INITIAL_MONTHS');

        const config = readFileSync('astro.config.mjs', 'utf8');
        expect(config).toContain("'/activity-history'");
    });

    it('点击加载更早记录会拉取外置片段并挂载；失败时给出可重试按钮且不丢文案', async () => {
        const { document, window } = parseHTML(
            `<!doctype html><html><body>
                <div class="ex-timeline" data-exercise-timeline data-scope="all" data-initial-scope='{"kind":"all"}' data-more-url="/activity-history/" data-more-count="2">
                    <article class="ex-month-row" data-month-key="2026-12"><div class="strava-card" data-exercise-id="r1" data-sport="run" data-date="2026-12-01"></div></article>
                    <button class="ex-more" type="button" data-ex-more>加载更早的记录（2 个月）</button>
                </div>
            </body></html>`
        );
        window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
        vi.stubGlobal('document', document);
        vi.stubGlobal('window', window);
        vi.stubGlobal('requestAnimationFrame', () => 1);
        vi.stubGlobal('cancelAnimationFrame', () => {});

        const fragmentHtml = `
            <article class="ex-month-row" data-month-key="2026-09"><div class="strava-card" data-exercise-id="old1" data-sport="run" data-date="2026-09-10"></div></article>
            <article class="ex-month-row" data-month-key="2026-08"><div class="strava-card" data-exercise-id="old2" data-sport="ride" data-date="2026-08-05"></div></article>
        `;
        let shouldFail = true;
        const fetchMock = vi.fn(async () =>
            shouldFail
                ? { ok: false, status: 500, text: async () => '' }
                : { ok: true, status: 200, text: async () => fragmentHtml }
        );
        vi.stubGlobal('fetch', fetchMock);

        const { initExerciseTimeline } = await import('../../src/lib/client/exercise-timeline');
        initExerciseTimeline();

        const btn = document.querySelector<HTMLButtonElement>('[data-ex-more]')!;
        // 1) 失败兜底：提示重试且保留可点击状态
        btn.click();
        await new Promise((r) => setTimeout(r, 10));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(btn.disabled).toBe(false);
        expect(btn.textContent).toContain('加载失败，点击重试');

        // 2) 点击重试成功：插入两个历史月份并移除按钮
        shouldFail = false;
        btn.click();
        await new Promise((r) => setTimeout(r, 10));
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(document.querySelectorAll('.ex-month-row')).toHaveLength(3);
        expect(document.querySelector('[data-exercise-id="old2"]')).not.toBeNull();
        expect(document.querySelector('[data-ex-more]')).toBeNull();
    });
});
