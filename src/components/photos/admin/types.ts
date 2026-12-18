/**
 * 相册管理台的类型（与公开页共用 `src/lib/photos/types.ts` 的字段口径）。
 */
import type { PhotoSortOrder } from '../../../lib/photos/types';

export type AlbumVisibility = 'public' | 'private' | 'owner_only';
export type { PhotoSortOrder };

export interface Album {
    id: string;
    slug: string;
    title: string;
    description?: string;
    visibility: AlbumVisibility;
    exposeGps?: boolean;
    coverPhotoId?: string | null;
    photoCount?: number;
    sortOrder?: number;
    createdAt?: string;
    updatedAt?: string;
}

export interface Photo {
    id: string;
    title?: string;
    caption?: string;
    visibility: 'public' | 'private';
    bucket: 'public' | 'private';
    albumIds?: string[];
    thumbUrl?: string | null;
    originalUrl?: string | null;
    originalKey?: string;
    thumbKey?: string;
    originalFilename?: string;
    dateTaken?: string | null;
    city?: string;
    width?: number;
    height?: number;
    size?: number;
    sortOrder?: number;
    exposeGps?: boolean;
    createdAt?: string;
    updatedAt?: string;
    exif?: Record<string, unknown>;
    gps?: { lat: number; lng: number } | null;
    album?: { id: string; slug: string; title: string; visibility: string; exposeGps?: boolean } | null;
    /** 照片标签（公开侧原样透出；后台可手工编辑） */
    tags?: string[];
    tagSource?: 'xmp' | 'ai' | 'manual' | '';
    tagStatus?: 'done' | 'pending' | 'processing' | 'failed' | '';
    tagError?: string;
    tagModel?: string;
    tagUpdatedAt?: string | null;
    tagRetries?: number;
}

export interface Health {
    ok: boolean;
    worker?: string;
    at?: string;
    redis?: string;
    r2Public?: string;
    r2Private?: string;
    adminAuth?: string;
    syncHub?: string;
    lastBackupAt?: string | null;
    rev?: number;
}

export type AlbumForm = {
    slug: string;
    title: string;
    description: string;
    visibility: AlbumVisibility;
    exposeGps: boolean;
    sortOrder: string;
    passphrase: string;
};

export type PhotoForm = {
    title: string;
    caption: string;
    dateTaken: string;
    city: string;
    albumId: string;
    sortOrder: string;
    exposeGps: boolean;
    /** 当前编辑器里的标签；保存时只有变化才随 PATCH 提交 */
    tags: string[];
};

export type UploadStatus = '排队' | '读取图片' | '生成缩略图' | '准备上传' | '上传原图' | '上传缩略图' | '上传视频' | '保存信息' | '完成' | '失败';

/** 可记录 failedStage 的处理阶段（不含排队/完成/失败本身）。 */
export type UploadStage = '读取图片' | '生成缩略图' | '准备上传' | '上传原图' | '上传缩略图' | '上传视频' | '保存信息';

export type UploadItem = {
    id: string;
    file: File;
    name: string;
    /** Live Photo 配对的视频（与图片同名）；普通照片没有 */
    video?: File;
    videoName?: string;
    status: UploadStatus;
    progress: number;
    error?: string;
    /** 入队快照：入队即定格，之后改下拉不影响已入队项。'' = 不归入相册。 */
    albumId: string;
    visibility: 'public' | 'private';
    /** 已失败次数（每次失败 +1）。 */
    attempts: number;
    failedStage?: UploadStage;
    queuedAt: number;
};

/** presign 返回的单文件槽位；同页会话内缓存，失败重试优先复用以免重复 presign 产生孤儿对象。 */
export interface PresignSlot {
    photoId: string;
    originalKey: string;
    thumbKey: string;
    originalPutUrl: string;
    thumbPutUrl: string;
    headers: Record<string, string>;
    thumbHeaders: Record<string, string>;
    /** Live Photo 第三槽（同目录 video.mov/mp4）；普通照片缺省 */
    videoKey?: string;
    videoPutUrl?: string;
    videoHeaders?: Record<string, string>;
}

export type SortKey = 'dateTaken' | 'createdAt' | 'sortOrder';

export type BatchState = { label: string; done: number; total: number };
