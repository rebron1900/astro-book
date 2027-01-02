import { describe, expect, it } from 'vitest';
import {
    createAiDrainRunner,
    formatAiDrainSummary,
    formatAiPauseReason,
    formatDurationCompact,
    type AiProcessRoundSummary
} from '../../src/components/photos/admin/ai-drain';
import { isPhotoFormDirty, photoFormFromPhoto } from '../../src/components/photos/admin/forms';
import type { Photo } from '../../src/components/photos/admin/types';

const samplePhoto: Photo = {
    id: 'p1',
    title: '海边日落',
    caption: '晚霞',
    visibility: 'public',
    bucket: 'public',
    tags: ['海边', '日落'],
    dateTaken: '2026-12-01T10:00:00.000Z',
    city: '青岛',
    albumIds: ['a1']
};

describe('photo-admin ai-drain.ts', () => {
    it('连续多轮消费直到 remaining === 0，每轮触发刷新并计算加权均耗', async () => {
        const rounds: AiProcessRoundSummary[] = [
            { processed: 3, tagged: 3, failed: 0, remaining: 2, avgLatencyMs: 2000, avgThumbMs: 200, avgModelMs: 1800, viaPrimary: 3 },
            { processed: 2, tagged: 2, failed: 0, remaining: 0, avgLatencyMs: 1000, avgThumbMs: 100, avgModelMs: 900, viaPrimary: 1, viaFallback: 1 }
        ];
        let callIndex = 0;
        let refreshes = 0;
        let finishedText = '';
        const runner = createAiDrainRunner({
            processRound: async () => rounds[callIndex++]!,
            onRoundComplete: async () => {
                refreshes += 1;
            },
            onFinish: (snap) => {
                finishedText = formatAiDrainSummary(snap).text;
            },
            sleep: async () => {}
        });

        expect(runner.start({ initialRemaining: 5 })).toBe(true);
        const snap = await runner.waitForIdle();
        expect(refreshes).toBe(2);
        expect(snap.stopReason).toBe('drained');
        expect(snap.rounds).toBe(2);
        expect(snap.processed).toBe(5);
        expect(snap.tagged).toBe(5);
        expect(snap.viaPrimary).toBe(4);
        expect(snap.viaFallback).toBe(1);
        expect(snap.remaining).toBe(0);
        expect(snap.avgLatencyMs).toBe(1600);
        expect(snap.avgThumbMs).toBe(160);
        expect(snap.avgModelMs).toBe(1440);
        expect(finishedText).toContain('共处理 5 张：成功 5');
        expect(finishedText).toContain('1.6s');
    });

    it('单实例防重入：运行中再次 start 不并发打两路，而是在队空后补复查一次', async () => {
        let calls = 0;
        let inFlight = 0;
        let maxInFlight = 0;
        let releaseFirst: (() => void) | null = null;
        const runner = createAiDrainRunner({
            processRound: async () => {
                calls += 1;
                inFlight += 1;
                maxInFlight = Math.max(maxInFlight, inFlight);
                if (calls === 1) {
                    await new Promise<void>((resolve) => {
                        releaseFirst = resolve;
                    });
                    inFlight -= 1;
                    return { processed: 2, tagged: 2, remaining: 0 };
                }
                inFlight -= 1;
                return { processed: 1, tagged: 1, remaining: 0 };
            },
            sleep: async () => {}
        });

        expect(runner.start()).toBe(true);
        expect(runner.start({ initialRemaining: 1 })).toBe(false);
        releaseFirst!();
        const snap = await runner.waitForIdle();
        expect(maxInFlight).toBe(1);
        expect(calls).toBe(2);
        expect(snap.tagged).toBe(3);
    });

    it('遇 locked 退避重试，最多 3 次后温和停止', async () => {
        let sleeps = 0;
        const runner = createAiDrainRunner({
            processRound: async () => ({ skipped: 'locked', processed: 0 }),
            sleep: async () => {
                sleeps += 1;
            },
            maxLockRetries: 3,
            lockBackoffMs: 10
        });
        runner.start();
        const snap = await runner.waitForIdle();
        expect(snap.stopReason).toBe('locked');
        expect(snap.lockedRetries).toBe(3);
        expect(sleeps).toBe(2);
        expect(formatAiDrainSummary(snap).text).toContain('占用锁');
    });

    it('遇 disabled / paused / 网络连续失败 / maxRounds 均温和收尾', async () => {
        const disabledRunner = createAiDrainRunner({
            processRound: async () => ({ disabled: true, processed: 0, remaining: 3 }),
            sleep: async () => {}
        });
        disabledRunner.start();
        expect((await disabledRunner.waitForIdle()).stopReason).toBe('disabled');

        const pausedRunner = createAiDrainRunner({
            processRound: async () => ({ paused: true, processed: 1, tagged: 1, remaining: 4, errors: ['primary_minute_limit'] }),
            sleep: async () => {}
        });
        pausedRunner.start();
        const pausedSnap = await pausedRunner.waitForIdle();
        expect(pausedSnap.stopReason).toBe('paused');
        expect(formatAiDrainSummary(pausedSnap).text).toContain('主模型每分钟限流');
        expect(formatAiDrainSummary(pausedSnap).kind).toBe('error');

        // 即使某轮响应 processed 大于实际完成数（tagged+failed+retried），均耗加权也只按实际处理数计权
        const weightRounds: AiProcessRoundSummary[] = [
            { processed: 2, tagged: 2, failed: 0, retried: 0, remaining: 4, avgLatencyMs: 1000, avgThumbMs: 100, avgModelMs: 900 },
            { processed: 6, tagged: 2, failed: 0, retried: 0, remaining: 1, paused: true, errors: ['primary_minute_limit'], avgLatencyMs: 2000, avgThumbMs: 200, avgModelMs: 1800 }
        ];
        let wi = 0;
        const weightRunner = createAiDrainRunner({
            processRound: async () => weightRounds[wi++]!,
            sleep: async () => {}
        });
        weightRunner.start();
        const weightSnap = await weightRunner.waitForIdle();
        expect(weightSnap.avgLatencyMs).toBe(1500);
        expect(weightSnap.avgThumbMs).toBe(150);
        expect(weightSnap.avgModelMs).toBe(1350);

        const errRunner = createAiDrainRunner({
            processRound: async () => {
                throw new Error('network down');
            },
            sleep: async () => {},
            maxNetworkRetries: 2
        });
        errRunner.start();
        const errSnap = await errRunner.waitForIdle();
        expect(errSnap.stopReason).toBe('error');
        expect(errSnap.lastError).toBe('network down');

        const capRunner = createAiDrainRunner({
            processRound: async () => ({ processed: 1, tagged: 1, remaining: 99 }),
            sleep: async () => {},
            maxRounds: 2
        });
        capRunner.start();
        const capSnap = await capRunner.waitForIdle();
        expect(capSnap.stopReason).toBe('max_rounds');
        expect(capSnap.rounds).toBe(2);
    });

    it('调用 stop() 立即中止退避并按 stopped 收尾', async () => {
        let abortSeen = false;
        const runner = createAiDrainRunner({
            processRound: async () => ({ skipped: 'locked', processed: 0 }),
            sleep: async (_ms, signal) =>
                new Promise<void>((resolve) => {
                    signal.addEventListener(
                        'abort',
                        () => {
                            abortSeen = true;
                            resolve();
                        },
                        { once: true }
                    );
                }),
            lockBackoffMs: 60000
        });
        runner.start();
        await new Promise((r) => setTimeout(r, 10));
        runner.stop();
        const snap = await runner.waitForIdle();
        expect(abortSeen).toBe(true);
        expect(snap.stopReason).toBe('stopped');
        expect(snap.running).toBe(false);
    });

    it('formatDurationCompact / formatAiPauseReason / isPhotoFormDirty', () => {
        expect(formatDurationCompact(450)).toBe('450ms');
        expect(formatDurationCompact(1850)).toBe('1.9s');
        expect(formatDurationCompact(12400)).toBe('12s');
        expect(formatAiPauseReason('primary_minute_limit')).toBe('主模型每分钟限流');
        expect(formatAiPauseReason('primary_daily_limit')).toBe('主模型每日限流');
        expect(formatAiPauseReason('fallback_daily_limit')).toBe('备用模型每日硬上限');

        const cleanForm = photoFormFromPhoto(samplePhoto);
        expect(isPhotoFormDirty(samplePhoto, cleanForm)).toBe(false);
        expect(isPhotoFormDirty(samplePhoto, { ...cleanForm, title: '改过的标题' })).toBe(true);
        expect(isPhotoFormDirty(samplePhoto, { ...cleanForm, tags: ['海边'] })).toBe(true);
    });
});
