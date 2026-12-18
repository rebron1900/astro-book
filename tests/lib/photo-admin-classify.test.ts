import { describe, expect, it } from 'vitest';

import { MAX_UPLOAD_BYTES, classifyFiles } from '../../src/components/photos/admin/image-pipeline';
import { errorCodeMessage } from '../../src/components/photos/admin/api';

type F = { name: string; type: string; size: number };
const file = (name: string, type: string, size = 1024): F => ({ name, type, size });

describe('上传文件分组：Live Photo 按 basename 配对', () => {
    it('同名图片 + 视频合成一个组；大小写不同与路径前缀也能配对', () => {
        const img = file('IMG_0001.HEIC', 'image/heic', 5000);
        const mov = file('img_0001.MOV', 'video/quicktime', 6000);
        const { groups, rejected } = classifyFiles([mov, img]);
        expect(rejected).toEqual([]);
        expect(groups).toHaveLength(1);
        expect(groups[0].image).toBe(img);
        expect(groups[0].video).toBe(mov);
        expect(groups[0].basename).toBe('img_0001');
    });

    it('普通图片单独成组，不要求视频', () => {
        const a = file('a.jpg', 'image/jpeg');
        const b = file('b.png', 'image/png');
        const { groups, rejected } = classifyFiles([a, b]);
        expect(rejected).toEqual([]);
        expect(groups.map((g) => [g.image.name, g.video])).toEqual([
            ['a.jpg', undefined],
            ['b.png', undefined]
        ]);
    });

    it('只有视频没有同名图片 → 整组拒收并提示', () => {
        const { groups, rejected } = classifyFiles([file('clip.MOV', 'video/quicktime')]);
        expect(groups).toEqual([]);
        expect(rejected[0].name).toBe('clip.MOV');
        expect(rejected[0].reason).toContain('缺少同名照片');
    });

    it('同名多图 / 同名多视频 → 冲突并整组拒收，不自动猜', () => {
        const one = classifyFiles([
            file('IMG_0001.jpg', 'image/jpeg'),
            file('IMG_0001.HEIC', 'image/heic'),
            file('IMG_0001.MOV', 'video/quicktime')
        ]);
        expect(one.groups).toEqual([]);
        expect(one.rejected).toHaveLength(3);
        expect(one.rejected.every((item) => item.reason.includes('同名图片或视频有多个'))).toBe(true);

        const two = classifyFiles([
            file('x.jpg', 'image/jpeg'),
            file('x.mov', 'video/quicktime'),
            file('x.mp4', 'video/mp4')
        ]);
        expect(two.groups).toEqual([]);
        expect(two.rejected.every((item) => item.reason.includes('同名图片或视频有多个'))).toBe(true);
    });

    it('图片大小在上传前预检；视频不写死上限，交给 presign 权威校验并透传限额提示', () => {
        const okSmall = classifyFiles([file('big.jpg', 'image/jpeg', MAX_UPLOAD_BYTES + 1)]);
        expect(okSmall.groups).toEqual([]);
        expect(okSmall.rejected[0].reason).toBe('超过 50MB');

        // 前端不再写死 100MB：后台把 MAX_VIDEO_BYTES 调到 100–500MB 后，大视频能进入配对与 presign
        const largeVideo = classifyFiles([
            file('a.jpg', 'image/jpeg'),
            file('a.mov', 'video/quicktime', 300 * 1024 * 1024)
        ]);
        expect(largeVideo.rejected).toEqual([]);
        expect(largeVideo.groups).toHaveLength(1);
        expect(largeVideo.groups[0].video?.name).toBe('a.mov');

        const bad = classifyFiles([file('a.gif', 'image/gif'), file('a.avi', 'video/x-msvideo')]);
        expect(bad.groups).toEqual([]);
        expect(bad.rejected).toHaveLength(2);
        expect(bad.rejected[0].reason).toContain('格式不支持');
    });
});

describe('presign 视频超额错误：中文限额提示', () => {
    it('invalid_video_size 透传服务端 limit', () => {
        expect(errorCodeMessage('invalid_video_size', 100 * 1024 * 1024)).toBe('视频大小超出上限（最多 100MB）');
        expect(errorCodeMessage('invalid_video_size', 300 * 1024 * 1024)).toBe('视频大小超出上限（最多 300MB）');
        expect(errorCodeMessage('invalid_video_size', 0)).toBe('视频大小超出上限');
    });

    it('video_conflict 与 unsupported_video_type 有友好提示', () => {
        expect(errorCodeMessage('video_conflict', 0)).toContain('Motion Photo 与 Live Photo');
        expect(errorCodeMessage('unsupported_video_type', 0)).toContain('MOV / MP4');
    });
});
