import { describe, expect, it } from 'vitest';
import {
    aiFormFromConfig,
    aiKeyHintLabel,
    beijingTime,
    buildAiModelsPayload,
    buildAiSavePayload,
    buildAiTestPayload,
    clampConcurrency,
    clampMaxTags,
    clampRoundMaxItems,
    emptyAiForm,
    formatAiProcessToast,
    modelIdsWithCurrent,
    normalizeImageDetail,
    primaryMinuteLimitWarning,
    type AiConfigView
} from '../../src/components/photos/admin/ai-settings-model';

const config = (patch: Partial<AiConfigView> = {}): AiConfigView => ({
    enabled: true,
    apiBaseUrl: 'https://gw.example/v1',
    apiKeyConfigured: true,
    apiKeyHint: '****abcd',
    primaryModel: 'm-primary',
    fallbackModel: 'm-fallback',
    prompt: 'tags: {maxTags}',
    defaultPrompt: 'default prompt',
    maxTags: 5,
    autoPublishOnDrain: false,
    timeoutMs: 20000,
    concurrency: 4,
    roundMaxItems: 10,
    imageDetail: 'low',
    failureThreshold: 4,
    cooldownMinutes: 10,
    cooldownStepsMinutes: [10, 20, 40],
    primaryPerMinute: 8,
    primaryPerDay: 300,
    primaryLimitAction: 'pause',
    fallbackPerDay: 50,
    maxRetries: 2,
    ...patch
});

describe('photo-admin ai-settings-model.ts', () => {
    it('aiFormFromConfig 映射配置且绝不回填已保存密钥', () => {
        const form = aiFormFromConfig(config());
        expect(form.enabled).toBe(true);
        expect(form.apiKey).toBe('');
        expect(form.clearApiKey).toBe(false);
        expect(form.maxTags).toBe('5');
        expect(form.primaryLimitAction).toBe('pause');
        expect(form.timeoutMs).toBe('20000');
        expect(form.concurrency).toBe('4');
        expect(form.roundMaxItems).toBe('10');
        expect(form.imageDetail).toBe('low');
        expect(aiKeyHintLabel(config())).toBe('已配置 ****abcd');
        expect(aiKeyHintLabel(config({ apiKeyConfigured: false }))).toBe('未配置');
    });

    it('buildAiSavePayload 密钥留空不提交、输入去空白提交、清空勾选独立传递', () => {
        const blank = buildAiSavePayload(emptyAiForm());
        expect('apiKey' in blank).toBe(false);
        expect('clearApiKey' in blank).toBe(false);

        const spaceOnly = buildAiSavePayload({ ...emptyAiForm(), apiKey: '   ' });
        expect('apiKey' in spaceOnly).toBe(false);

        const withKey = buildAiSavePayload({ ...emptyAiForm(), apiKey: '  sk-new  ', clearApiKey: true, timeoutMs: 'bad' });
        expect(withKey.apiKey).toBe('sk-new');
        expect(withKey.clearApiKey).toBe(true);
        expect(withKey.timeoutMs).toBe(15000);
        expect(withKey.maxTags).toBe(3);

        const zeroLimits = buildAiSavePayload({ ...emptyAiForm(), primaryPerMinute: '0', primaryPerDay: '0', failureThreshold: '0' });
        expect(zeroLimits.primaryPerMinute).toBe(0);
        expect(zeroLimits.primaryPerDay).toBe(0);
        expect(zeroLimits.failureThreshold).toBe(3);
    });

    it('buildAiModelsPayload / buildAiTestPayload 仅在非空时携带 apiKey', () => {
        const form = { ...emptyAiForm(), apiBaseUrl: '  https://gw.example/v1  ' };
        expect(buildAiModelsPayload(form)).toEqual({ apiBaseUrl: 'https://gw.example/v1', timeoutMs: 15000 });
        expect('apiKey' in buildAiTestPayload(form)).toBe(false);
        expect(buildAiTestPayload({ ...form, apiKey: ' k ' }).apiKey).toBe('k');
        expect(buildAiTestPayload(form).model).toBe(form.primaryModel);
        expect(buildAiTestPayload({ ...form, imageDetail: 'low' }).imageDetail).toBe('low');
        expect(buildAiTestPayload(form).imageDetail).toBe('auto');
    });

    it('concurrency / roundMaxItems / imageDetail clamp 与低限流提示', () => {
        expect(clampConcurrency('0')).toBe(1);
        expect(clampConcurrency('99')).toBe(6);
        expect(clampConcurrency('bad')).toBe(3);

        expect(clampRoundMaxItems('0')).toBe(1);
        expect(clampRoundMaxItems('50')).toBe(20);
        expect(clampRoundMaxItems('bad')).toBe(12);

        expect(normalizeImageDetail('LOW')).toBe('low');
        expect(normalizeImageDetail('high')).toBe('high');
        expect(normalizeImageDetail('other')).toBe('auto');

        expect(primaryMinuteLimitWarning('5', '3')).toContain('5 次');
        expect(primaryMinuteLimitWarning('12', '3')).toBe('');
        expect(primaryMinuteLimitWarning('0', '3')).toBe('');

        const saved = buildAiSavePayload({ ...emptyAiForm(), concurrency: '9', roundMaxItems: '0', imageDetail: 'high' });
        expect(saved.concurrency).toBe(6);
        expect(saved.roundMaxItems).toBe(1);
        expect(saved.imageDetail).toBe('high');
    });

    it('clampMaxTags / modelIdsWithCurrent / formatAiProcessToast / beijingTime', () => {
        expect(clampMaxTags('0')).toBe(1);
        expect(clampMaxTags('99')).toBe(10);
        expect(clampMaxTags('abc')).toBe(3);
        expect(clampMaxTags('4.6')).toBe(5);

        expect(modelIdsWithCurrent([{ id: 'a' }, { id: 'b' }], 'c')).toEqual(['c', 'a', 'b']);
        expect(modelIdsWithCurrent([{ id: 'a' }], 'a')).toEqual(['a']);
        expect(modelIdsWithCurrent([], '')).toEqual([]);

        expect(formatAiProcessToast({ processed: 5, tagged: 3, failed: 1, paused: false, disabled: false })).toBe('本轮处理 5 张：成功 3，失败 1');
        expect(formatAiProcessToast({ processed: 5, tagged: 3, failed: 1, paused: true, disabled: true })).toContain('，队列已暂停（AI 未启用）');
        expect(formatAiProcessToast({ processed: 0, tagged: 0, failed: 0, paused: false, disabled: false, skipped: 'locked' })).toBe('已有消费在运行，稍后再试');

        expect(beijingTime(null)).toBe('—');
        expect(beijingTime('not-a-date')).toBe('—');
        expect(beijingTime('2026-12-27T03:00:00.000Z')).toContain('2026');
    });
});
