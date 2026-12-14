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
};

export type UploadStatus = '排队' | '读取图片' | '生成缩略图' | '申请签名' | '上传原图' | '上传缩略图' | '写入元数据' | '完成' | '失败';

export type UploadItem = {
    id: string;
    file: File;
    name: string;
    status: UploadStatus;
    progress: number;
    error?: string;
};

export type SortKey = 'dateTaken' | 'createdAt' | 'sortOrder';

export type BatchState = { label: string; done: number; total: number };
