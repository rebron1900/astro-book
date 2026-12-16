import { describe, expect, it } from 'vitest';

import {
    batchEditFieldCount,
    batchEditIssue,
    buildBatchEditPayload,
    cleanTagList,
    clearsAllTags,
    createBatchEditDraft,
    parseTagInput
} from '../../src/components/photos/admin/batch-edit';
import type { Photo } from '../../src/components/photos/admin/types';

const photo = (overrides: Partial<Photo> = {}): Photo => ({
    id: 'p',
    visibility: 'public',
    bucket: 'public',
    title: '原标题',
    caption: '原描述',
    dateTaken: '2026-01-18T07:42:00.000Z',
    city: '杭州',
    albumIds: ['a1'],
    sortOrder: 3,
    exposeGps: false,
    tags: ['旧标签', '日落'],
    ...overrides
});

describe('批量编辑：默认不更新', () => {
    it('空草稿字段数为 0、校验通过、负载为空对象', () => {
        const draft = createBatchEditDraft();
        expect(batchEditFieldCount(draft)).toBe(0);
        expect(batchEditIssue(draft)).toBe('');
        expect(buildBatchEditPayload(draft, photo())).toEqual({});
    });

    it('未触碰字段绝不进入 PATCH 负载', () => {
        const draft = createBatchEditDraft();
        draft.city.mode = 'set';
        draft.city.value = '成都';
        const payload = buildBatchEditPayload(draft, photo());
        expect(payload).toEqual({ city: '成都' });
        expect(Object.keys(payload)).not.toContain('title');
        expect(Object.keys(payload)).not.toContain('tags');
        expect(batchEditFieldCount(draft)).toBe(1);
    });
});

describe('批量编辑：文本/时间/相册/权重/GPS 部分更新', () => {
    it('标题设为新值与清空', () => {
        const draft = createBatchEditDraft();
        draft.title = { mode: 'set', value: '新标题' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ title: '新标题' });
        draft.title = { mode: 'clear', value: '' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ title: '' });
    });

    it('描述与城市清空', () => {
        const draft = createBatchEditDraft();
        draft.caption.mode = 'clear';
        draft.city.mode = 'clear';
        expect(buildBatchEditPayload(draft, photo())).toEqual({ caption: '', city: '' });
    });

    it('拍摄时间设为本地输入转 ISO，清空提交 null', () => {
        const draft = createBatchEditDraft();
        draft.dateTaken = { mode: 'set', value: '2026-05-01T09:30' };
        expect(Number.isNaN(Date.parse(String(buildBatchEditPayload(draft, photo()).dateTaken)))).toBe(false);
        draft.dateTaken = { mode: 'clear', value: '' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ dateTaken: null });
    });

    it('相册移入与移出未归类', () => {
        const draft = createBatchEditDraft();
        draft.albumId = { mode: 'set', value: 'a2' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ albumId: 'a2' });
        draft.albumId = { mode: 'none', value: '' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ albumId: '' });
    });

    it('排序权重统一数值，公开 GPS 显式 true/false', () => {
        const draft = createBatchEditDraft();
        draft.sortOrder = { mode: 'set', value: '9' };
        draft.exposeGps = { mode: 'show' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ sortOrder: 9, exposeGps: true });
        draft.exposeGps = { mode: 'hide' };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ sortOrder: 9, exposeGps: false });
    });

    it('多字段同时提交且字段数统计准确', () => {
        const draft = createBatchEditDraft();
        draft.title = { mode: 'set', value: '统一标题' };
        draft.albumId = { mode: 'none', value: '' };
        draft.sortOrder = { mode: 'set', value: '0' };
        draft.tags = { mode: 'append', value: ['新标签'] };
        expect(batchEditFieldCount(draft)).toBe(4);
        expect(buildBatchEditPayload(draft, photo())).toEqual({
            title: '统一标题',
            albumId: '',
            sortOrder: 0,
            tags: ['旧标签', '日落', '新标签']
        });
    });
});

describe('批量编辑：标签追加/移除/覆盖', () => {
    it('追加标签：并集去重（忽略大小写）且最多 10 个', () => {
        const target = photo({ tags: ['海边', 'sunset'] });
        const draft = createBatchEditDraft();
        draft.tags = { mode: 'append', value: ['Sunset', ' 夜景 ', '夜景'] };
        expect(buildBatchEditPayload(draft, target)).toEqual({ tags: ['海边', 'sunset', '夜景'] });

        const full = photo({ tags: Array.from({ length: 10 }, (_, i) => `t${i}`) });
        draft.tags = { mode: 'append', value: ['新标签'] };
        const payload = buildBatchEditPayload(draft, full);
        expect(Object.keys(payload)).not.toContain('tags');
    });

    it('追加标签如果没有实际新增则不提交 tags', () => {
        const draft = createBatchEditDraft();
        draft.tags = { mode: 'append', value: ['日落'] };
        expect(buildBatchEditPayload(draft, photo())).toEqual({});
    });

    it('移除指定标签忽略大小写', () => {
        const target = photo({ tags: ['Sunset', '海边', '日落'] });
        const draft = createBatchEditDraft();
        draft.tags = { mode: 'remove', value: ['sunset', '海边'] };
        expect(buildBatchEditPayload(draft, target)).toEqual({ tags: ['日落'] });
    });

    it('覆盖为指定标签与清空全部标签', () => {
        const draft = createBatchEditDraft();
        draft.tags = { mode: 'replace', value: ['新一', '新二'] };
        expect(buildBatchEditPayload(draft, photo())).toEqual({ tags: ['新一', '新二'] });
        expect(clearsAllTags(draft)).toBe(false);

        draft.tags = { mode: 'replace', value: [] };
        expect(clearsAllTags(draft)).toBe(true);
        expect(buildBatchEditPayload(draft, photo())).toEqual({ tags: [] });
        expect(buildBatchEditPayload(draft, photo({ tags: [] }))).toEqual({});
    });
});

describe('批量编辑：校验与输入清洗', () => {
    it('设置为空或非法值给出校验提示', () => {
        const draft = createBatchEditDraft();
        draft.title = { mode: 'set', value: '   ' };
        expect(batchEditIssue(draft)).toContain('标题');
        draft.title.mode = 'keep';
        draft.sortOrder = { mode: 'set', value: 'abc' };
        expect(batchEditIssue(draft)).toContain('排序权重');
        draft.sortOrder.mode = 'keep';
        draft.albumId = { mode: 'set', value: '' };
        expect(batchEditIssue(draft)).toContain('相册');
        draft.albumId.mode = 'keep';
        draft.tags = { mode: 'append', value: [] };
        expect(batchEditIssue(draft)).toContain('追加');
        draft.tags = { mode: 'remove', value: [] };
        expect(batchEditIssue(draft)).toContain('移除');
        draft.tags = { mode: 'replace', value: [] };
        expect(batchEditIssue(draft)).toBe('');
    });

    it('标签清洗与分隔输入解析', () => {
        expect(cleanTagList([' 海边 ', '海边', '', 'a   b', 'x'.repeat(40), ...Array.from({ length: 12 }, (_, i) => `t${i}`)])).toHaveLength(10);
        expect(cleanTagList([' 海边 ', '海边', 'a   b'])).toEqual(['海边', 'a b']);
        expect(parseTagInput('海边，日落、夜景\n海边')).toEqual(['海边', '日落', '夜景']);
    });
});
