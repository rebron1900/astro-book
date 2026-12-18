import { describe, expect, it } from 'vitest';

import type { UploadItem } from '../../src/components/photos/admin/types';
import {
    cacheLikeOf,
    failedUploadsOf,
    isUploadStage,
    normalizeRestoredStatus,
    normalizeStoredUploadRecord,
    presignSlotExpired,
    recordToUploadItem,
    restoredItemsFromRecords,
    resumeStageFor,
    retryableUploadsOf,
    toStoredUploadRecord,
    uploadStageIndex,
    type UploadStageCacheLike
} from '../../src/components/photos/admin/upload-queue';

const fullCache: UploadStageCacheLike = {
    hasThumb: true,
    hasHashMeta: true,
    hasSlot: true,
    originalDone: true,
    thumbDone: true
};
const noCache: UploadStageCacheLike = {
    hasThumb: false,
    hasHashMeta: false,
    hasSlot: false,
    originalDone: false,
    thumbDone: false,
    hasVideo: false,
    videoDone: false
};

describe('上传队列：阶段续跑起点', () => {
    it('保存信息失败且两张图都已传完 → 只重 commit', () => {
        expect(resumeStageFor('保存信息', fullCache)).toBe('保存信息');
    });

    it('保存信息失败但缩略图没传完 → 接着传缩略图', () => {
        expect(resumeStageFor('保存信息', { ...fullCache, thumbDone: false })).toBe('上传缩略图');
    });

    it('上传缩略图失败且原图已传 → 接着传缩略图 + commit', () => {
        expect(resumeStageFor('上传缩略图', fullCache)).toBe('上传缩略图');
    });

    it('上传原图失败且已有 slot → 接着原图起', () => {
        expect(resumeStageFor('上传原图', { ...fullCache, originalDone: false, thumbDone: false })).toBe('上传原图');
        // 缓存再不全也不能跳过原图：已有 slot 就从原图起
        expect(resumeStageFor('保存信息', { hasSlot: true })).toBe('上传原图');
    });

    it('准备上传失败且本地产物齐 → 只重 presign', () => {
        expect(resumeStageFor('准备上传', { hasThumb: true, hasHashMeta: true })).toBe('准备上传');
    });

    it('缓存不完整时回落到第一个缺失阶段，绝不拿过期 slot 硬重试', () => {
        expect(resumeStageFor('准备上传', noCache)).toBe('读取图片');
        expect(resumeStageFor('上传原图', noCache)).toBe('读取图片');
        expect(resumeStageFor('保存信息', { hasThumb: true, hasHashMeta: true })).toBe('准备上传');
        expect(resumeStageFor('保存信息', noCache)).toBe('读取图片');
    });

    it('Live Photo：视频没传完时保存信息失败回到上传视频，视频传完才只重 commit', () => {
        const withVideo = { ...fullCache, hasVideo: true, videoDone: false };
        expect(resumeStageFor('保存信息', withVideo)).toBe('上传视频');
        expect(resumeStageFor('保存信息', { ...withVideo, videoDone: true })).toBe('保存信息');
        expect(resumeStageFor('上传视频', withVideo)).toBe('上传视频');
        expect(resumeStageFor('上传视频', { ...withVideo, originalDone: false })).toBe('上传原图');
        expect(resumeStageFor('上传视频', { ...withVideo, hasSlot: false })).toBe('准备上传');
    });

    it('生成缩略图/读取失败与无记录 → 从解码起', () => {
        expect(resumeStageFor('生成缩略图', fullCache)).toBe('生成缩略图');
        expect(resumeStageFor('读取图片', fullCache)).toBe('读取图片');
        expect(resumeStageFor(undefined, fullCache)).toBe('读取图片');
    });

    it('阶段序号单调递增，未知阶段为 -1', () => {
        expect(uploadStageIndex('读取图片')).toBe(0);
        expect(uploadStageIndex('上传视频')).toBe(5);
        expect(uploadStageIndex('保存信息')).toBe(6);
        expect(uploadStageIndex('不存在')).toBe(-1);
        expect(uploadStageIndex(undefined)).toBe(-1);
        expect(isUploadStage('保存信息')).toBe(true);
        expect(isUploadStage('失败')).toBe(false);
    });

    it('presignSlotExpired：过期时间已过为 true，未到期/无时间为 false', () => {
        expect(presignSlotExpired(1000, 999)).toBe(false);
        expect(presignSlotExpired(1000, 1000)).toBe(true);
        expect(presignSlotExpired(1000, 1001)).toBe(true);
        expect(presignSlotExpired(undefined, 2000)).toBe(false);
    });

    it('cacheLikeOf 按缓存对象实际内容判定', () => {
        expect(cacheLikeOf(undefined, undefined)).toEqual(noCache);
        expect(cacheLikeOf(undefined, {})).toEqual(noCache);
        const blob = new Blob(['x'], { type: 'image/webp' });
        const video = new File(['v'], 'IMG_1.MOV', { type: 'video/quicktime' });
        expect(
            cacheLikeOf(
                { video },
                {
                    thumb: { blob, contentType: 'image/webp' },
                    hash: 'abc',
                    meta: { exif: {}, gps: null, dateTaken: null, tags: [] },
                    slot: {
                        photoId: 'ph_x',
                        originalKey: 'o',
                        thumbKey: 't',
                        originalPutUrl: 'u',
                        thumbPutUrl: 'u2',
                        headers: {},
                        thumbHeaders: {}
                    },
                    originalDone: true
                }
            )
        ).toEqual({ hasThumb: true, hasHashMeta: true, hasSlot: true, originalDone: true, thumbDone: false, hasVideo: true, videoDone: false });
    });
});

describe('上传队列：可重试集合', () => {
    const items = [
        { id: '1', status: '排队' },
        { id: '2', status: '失败' },
        { id: '3', status: '上传原图' },
        { id: '4', status: '完成' },
        { id: '5', status: '失败' }
    ] as Array<{ id: string; status: UploadItem['status'] }>;

    it('重试全部失败只捞失败项', () => {
        expect(failedUploadsOf(items).map((item) => item.id)).toEqual(['2', '5']);
        expect(retryableUploadsOf(items).map((item) => item.id)).toEqual(['2', '5']);
    });
});

describe('上传队列：恢复归一化', () => {
    it('进行中状态一律归一为排队，失败保留，完成/未知丢弃', () => {
        for (const stage of ['读取图片', '生成缩略图', '准备上传', '上传原图', '上传缩略图', '上传视频', '保存信息'] as const) {
            expect(normalizeRestoredStatus(stage), stage).toBe('排队');
        }
        expect(normalizeRestoredStatus('排队')).toBe('排队');
        expect(normalizeRestoredStatus('失败')).toBe('失败');
        expect(normalizeRestoredStatus('完成')).toBeNull();
        expect(normalizeRestoredStatus('bogus')).toBeNull();
        expect(normalizeRestoredStatus(undefined)).toBeNull();
    });
});

describe('上传队列：记录防御解析与恢复映射', () => {
    const blob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
    const goodRecord = {
        id: 'u1',
        name: 'IMG_001.jpg',
        type: 'image/jpeg',
        size: blob.size,
        lastModified: 1730000000000,
        blob,
        albumId: 'a1',
        visibility: 'private',
        attempts: 2,
        failedStage: '上传缩略图',
        error: '网络断了',
        status: '失败',
        queuedAt: 1730000001000
    };

    it('合法记录原样保留关键字段', () => {
        const record = normalizeStoredUploadRecord(goodRecord);
        expect(record).not.toBeNull();
        expect(record?.id).toBe('u1');
        expect(record?.albumId).toBe('a1');
        expect(record?.visibility).toBe('private');
        expect(record?.attempts).toBe(2);
        expect(record?.failedStage).toBe('上传缩略图');
        expect(record?.error).toBe('网络断了');
        expect(record?.status).toBe('失败');
        expect(record?.blob).toBe(blob);
    });

    it('进行中记录恢复为排队；attempts 越界被钳；非法阶段/可见性回默认', () => {
        const record = normalizeStoredUploadRecord({
            ...goodRecord,
            status: '上传原图',
            attempts: 5000,
            failedStage: '不存在',
            visibility: 'owner_only'
        });
        expect(record?.status).toBe('排队');
        expect(record?.attempts).toBe(999);
        expect(record?.failedStage).toBeUndefined();
        expect(record?.visibility).toBe('public');
    });

    it('缺 Blob、缺 id/name、完成状态一律丢弃', () => {
        expect(normalizeStoredUploadRecord({ ...goodRecord, blob: undefined })).toBeNull();
        expect(normalizeStoredUploadRecord({ ...goodRecord, blob: { size: 1 } })).toBeNull();
        expect(normalizeStoredUploadRecord({ ...goodRecord, id: '' })).toBeNull();
        expect(normalizeStoredUploadRecord({ ...goodRecord, name: '' })).toBeNull();
        expect(normalizeStoredUploadRecord({ ...goodRecord, status: '完成' })).toBeNull();
        expect(normalizeStoredUploadRecord(null)).toBeNull();
        expect(normalizeStoredUploadRecord('nope')).toBeNull();
    });

    it('恢复映射重建 File 并保留快照；坏记录跳过', () => {
        const items = restoredItemsFromRecords([
            goodRecord,
            { ...goodRecord, id: 'bad', blob: null },
            { ...goodRecord, id: 'u2', status: '保存信息', failedStage: '保存信息' }
        ]);
        expect(items.map((item) => item.id)).toEqual(['u1', 'u2']);
        expect(items[0].status).toBe('失败');
        expect(items[0].attempts).toBe(2);
        expect(items[0].albumId).toBe('a1');
        expect(items[0].visibility).toBe('private');
        expect(items[0].file).toBeInstanceOf(File);
        expect(items[0].file.name).toBe('IMG_001.jpg');
        expect(items[0].file.size).toBe(blob.size);
        expect(items[0].file.lastModified).toBe(1730000000000);
        expect(items[1].status).toBe('排队');
    });

    it('recordToUploadItem 与 toStoredUploadRecord 往返保留归属快照', () => {
        const record = normalizeStoredUploadRecord(goodRecord);
        expect(record).not.toBeNull();
        const item = recordToUploadItem(record as NonNullable<typeof record>);
        const again = toStoredUploadRecord(item, item.file);
        expect(again.albumId).toBe('a1');
        expect(again.visibility).toBe('private');
        expect(again.attempts).toBe(2);
        expect(again.failedStage).toBe('上传缩略图');
        expect(again.status).toBe('失败');
    });

    it('完成项不能持久化（明确抛错，不静默存坏数据）', () => {
        const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
        const item: UploadItem = {
            id: 'done',
            file,
            name: 'a.jpg',
            status: '完成',
            progress: 100,
            albumId: '',
            visibility: 'public',
            attempts: 0,
            queuedAt: 1
        };
        expect(() => toStoredUploadRecord(item, file)).toThrow('状态不可恢复');
    });

    it('Live Photo 视频 Blob 随队列记录落盘并在恢复时重建 File', () => {
        const image = new File(['jpg'], 'IMG_0001.HEIC', { type: 'image/heic' });
        const video = new File(['mov'], 'IMG_0001.MOV', { type: 'video/quicktime' });
        const item: UploadItem = {
            id: 'live-1',
            file: image,
            name: image.name,
            video,
            videoName: video.name,
            status: '失败',
            progress: 0,
            albumId: '',
            visibility: 'public',
            attempts: 1,
            queuedAt: 100
        };
        const record = toStoredUploadRecord(item, image);
        expect(record.videoBlob).toBeInstanceOf(Blob);
        expect(record.videoName).toBe('IMG_0001.MOV');
        const restored = recordToUploadItem(normalizeStoredUploadRecord(record)!);
        expect(restored.video).toBeInstanceOf(File);
        expect(restored.video?.name).toBe('IMG_0001.MOV');
        expect(restored.video?.type).toBe('video/quicktime');
        expect(restored.videoName).toBe('IMG_0001.MOV');
    });
});
