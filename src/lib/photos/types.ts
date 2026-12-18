/**
 * 相册模块的共享类型（零运行时依赖，客户端与服务端共用）。
 *
 * 刻意不 import photos.json：这里只放类型，页面数据仍由
 * `src/api/stores/photos.ts` 在构建期读取，避免清单被打进客户端 bundle。
 */

export interface PhotoExif {
    make?: string;
    model?: string;
    lens?: string;
    fNumber?: number;
    exposureTime?: string;
    iso?: number;
    focalLength?: string;
}

export interface PhotoGps {
    lat: number;
    lng: number;
}

export interface PhotoAlbum {
    id: string;
    slug: string;
    title: string;
    description?: string;
    coverPhotoId?: string | null;
    coverUrl?: string | null;
    photoCount?: number;
    sortOrder?: number;
    createdAt?: string | null;
    updatedAt?: string | null;
    /** 仅用于构建期兜底；公开清单理论上不带这个字段 */
    visibility?: string;
}

export interface PhotoColor {
    /** 主色 #rrggbb，来自 ThumbHash 平均色或真实图片取色；旧清单可缺省 */
    dominantColor?: string;
    /** 色相 0–359 */
    hue?: number;
    /** 饱和度 0–1 */
    sat?: number;
    /** 亮度 0–1 */
    light?: number;
}

/** 动态照片的视频来源，与 Afilmory 清单契约一致：二选一。 */
export type PhotoVideo =
    | {
          type: 'motion-photo';
          /** 视频段在原图内的起始字节偏移（从文件头算起） */
          offset: number;
          /** 视频段字节长度（必填，与后端/同步脚本校验一致） */
          size: number;
          presentationTimestamp?: number;
      }
    | {
          type: 'live-photo';
          videoUrl: string;
      };

export interface PhotoItem extends PhotoColor {
    id: string;
    albumIds: string[];
    albumSlugs: string[];
    title?: string;
    caption?: string;
    width: number;
    height: number;
    thumbHash?: string;
    dateTaken?: string | null;
    city?: string;
    exif?: PhotoExif;
    gps?: PhotoGps | null;
    /** 照片标签；旧清单可能缺省，消费端按 [] 处理 */
    tags?: string[];
    originalUrl: string;
    thumbUrl: string;
    /** 动态照片视频信息；老前端会忽略该可选字段 */
    video?: PhotoVideo;
    visibility?: string;
}

export interface PhotoManifest {
    rev: number;
    generatedAt: string;
    albums: PhotoAlbum[];
    photos: PhotoItem[];
}

export type PhotoSortOrder = 'newest' | 'oldest';
