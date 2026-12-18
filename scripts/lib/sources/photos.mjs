import { colorFieldsFromThumbHash } from '../photos-color.mjs';

/**
 * photo-api 公开清单 → src/data/photos.json（/photos/ 与 /photos/[album]/ 静态构建）。
 *
 * 三道隐私防线中的第二道：
 * 1. 后端 /public-manifest 只返回 visibility === 'public'；
 * 2. 本模块再按相册白名单过滤一遍，并只保留页面真正消费的字段；
 *    未归入相册的公开照片保留（albumIds/albumSlugs 为空数组），不丢弃。
 * 3. 构建前 scripts/check-public-data.mjs 扫描 src/data 与 dist，命中私密标记直接失败。
 *
 * optional: true 是硬要求：NAS 离线、photo-api 重启或返回 5xx 时只告警，
 * 保留仓库里上一版 photos.json，绝不把公开相册清空或让整站构建失败。
 */
const DEFAULT_API_BASE = "https://less.190102.xyz:4433/api/photos";
const FETCH_TIMEOUT_MS = 20000;

export const meta = {
  id: "photos",
  optional: true,
  credentials: [],
  optionalCredentials: ["PHOTOS_API_BASE", "PHOTOS_SYNC_TOKEN"],
  sensitiveHeaders: ["x-sync-token"],
  datasets: ["photos.manifest"],
  datasetVersions: { "photos.manifest": 1 },
  description: "photo-api 公开相册清单（只含 public，已脱敏 GPS，不含任何私密桶 key）"
};

function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function asString(value, max = 500) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function asNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asNullableString(value, max = 500) {
  return typeof value === "string" && value ? value.slice(0, max) : null;
}

function sanitizeAlbum(album) {
  return {
    id: asString(album?.id, 64),
    slug: asString(album?.slug, 64),
    title: asString(album?.title, 120),
    description: asString(album?.description, 500),
    coverPhotoId: asNullableString(album?.coverPhotoId, 64),
    coverUrl: asNullableString(album?.coverUrl, 1000),
    photoCount: Math.max(0, Math.round(asNumber(album?.photoCount))),
    sortOrder: asNumber(album?.sortOrder),
    createdAt: asNullableString(album?.createdAt, 40),
    updatedAt: asNullableString(album?.updatedAt, 40)
  };
}

function sanitizeExif(exif) {
  if (!exif || typeof exif !== "object") return {};
  const out = {};
  for (const key of ["make", "model", "lens", "exposureTime", "focalLength"]) {
    if (typeof exif[key] === "string" && exif[key].trim()) out[key] = exif[key].trim().slice(0, 80);
  }
  for (const key of ["fNumber", "iso"]) {
    const value = Number(exif[key]);
    if (Number.isFinite(value) && value > 0) out[key] = value;
  }
  return out;
}

function sanitizeGps(gps) {
  if (!gps || typeof gps !== "object") return null;
  const lat = Number(gps.lat);
  const lng = Number(gps.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function sanitizeColor(photo) {
  const hex = typeof photo?.dominantColor === 'string' ? photo.dominantColor.trim().toLowerCase() : '';
  const hue = Number(photo?.hue);
  const sat = Number(photo?.sat);
  const light = Number(photo?.light);
  if (/^#[0-9a-f]{6}$/.test(hex) && Number.isFinite(hue) && Number.isFinite(sat) && Number.isFinite(light)) {
    return {
      dominantColor: hex,
      hue: Math.round((((hue % 360) + 360) % 360)),
      sat: Math.min(1, Math.max(0, sat)),
      light: Math.min(1, Math.max(0, light))
    };
  }
  return colorFieldsFromThumbHash(typeof photo?.thumbHash === 'string' ? photo.thumbHash : '');
}

function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    let tag = raw.trim().replace(/\s+/g, ' ');
    if (tag.length > 32) tag = tag.slice(0, 32).trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}

/**
 * 动态照片视频字段白名单：与 PhotoItem.video 契约一致，二选一。
 * 非法/越界一律丢弃（不让脏数据进公开清单）。
 */
function sanitizeVideo(video) {
  if (!video || typeof video !== "object") return null;
  if (video.type === "motion-photo") {
    const offset = video.offset;
    const size = video.size;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0) return null;
    if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) return null;
    const out = { type: "motion-photo", offset, size };
    if (typeof video.presentationTimestamp === "number" && Number.isFinite(video.presentationTimestamp) && video.presentationTimestamp >= 0) {
      out.presentationTimestamp = video.presentationTimestamp;
    }
    return out;
  }
  if (video.type === "live-photo") {
    const rawUrl = asString(video.videoUrl, 1000);
    if (!/^https?:\/\//i.test(rawUrl)) return null;
    return { type: "live-photo", videoUrl: rawUrl };
  }
  return null;
}

function sanitizePhoto(photo, publicAlbumIds, publicAlbumSlugs) {
  const video = sanitizeVideo(photo?.video);
  const rawIds = Array.isArray(photo?.albumIds) ? photo.albumIds.filter((id) => typeof id === 'string' && id) : [];
  const albumIds = rawIds.filter((id) => publicAlbumIds.has(id));
  // 原本就未归类（rawIds 为空）的公开照片保留；只属于非公开相册的照片必须丢弃，
  // 不能因为白名单过滤后 albumIds 变空就被洗白成「未归类公开照」。
  if (rawIds.length > 0 && albumIds.length === 0) return null;
  const color = sanitizeColor(photo);
  return {
    id: asString(photo.id, 64),
    albumIds,
    albumSlugs: albumIds.map((id) => publicAlbumSlugs.get(id)).filter(Boolean),
    title: asString(photo.title, 160),
    caption: asString(photo.caption, 1000),
    width: Math.max(0, Math.round(asNumber(photo.width))),
    height: Math.max(0, Math.round(asNumber(photo.height))),
    thumbHash: asString(photo.thumbHash, 256),
    dateTaken: asNullableString(photo.dateTaken, 40),
    city: asString(photo.city, 80),
    tags: sanitizeTags(photo.tags),
    exif: sanitizeExif(photo.exif),
    gps: sanitizeGps(photo.gps),
    originalUrl: asString(photo.originalUrl, 1000),
    thumbUrl: asString(photo.thumbUrl, 1000),
    ...(video ? { video } : {}),
    ...(color || {}),
    visibility: "public"
  };
}

/** 把后端清单收敛成前端唯一契约；非法/私密记录一律丢弃，不抛异常。 */
export function normalizeManifest(raw) {
  if (!raw || typeof raw !== "object") throw new Error("[photos] 清单不是对象");
  if (!Array.isArray(raw.albums) || !Array.isArray(raw.photos)) {
    throw new Error("[photos] 清单缺少 albums / photos 数组");
  }
  const albums = raw.albums
    .filter((album) => album && album.visibility === "public")
    .map(sanitizeAlbum)
    .filter((album) => album.id && album.slug);
  const publicAlbumIds = new Set(albums.map((album) => album.id));
  const publicAlbumSlugs = new Map(albums.map((album) => [album.id, album.slug]));
  const photos = raw.photos
    .filter((photo) => photo && photo.visibility === "public")
    .map((photo) => sanitizePhoto(photo, publicAlbumIds, publicAlbumSlugs))
    .filter(Boolean);
  return {
    rev: Math.max(0, Math.round(asNumber(raw.rev))),
    generatedAt: asString(raw.generatedAt, 40) || new Date().toISOString(),
    albums,
    photos
  };
}

export async function collect(ctx) {
  const base = trimSlash(ctx.env.PHOTOS_API_BASE || DEFAULT_API_BASE);
  const token = ctx.env.PHOTOS_SYNC_TOKEN;
  const headers = token ? { "X-Sync-Token": token } : {};
  try {
    const raw = await ctx.fetchJson(`${base}/public-manifest`, { headers }, FETCH_TIMEOUT_MS);
    const manifest = normalizeManifest(raw);
    return { outputs: [{ dataset: "photos.manifest", data: manifest, complete: true }] };
  } catch (error) {
    ctx.log.warn(`[photos] 拉取公开清单失败，保留已有数据: ${error.message}`);
    const previous = ctx.previous("photos.manifest");
    if (previous) {
      // 执行器会判定「无变化」而不写盘，等价于保留上一版。
      return { outputs: [{ dataset: "photos.manifest", data: previous, complete: true }] };
    }
    throw new Error(`[photos] 拉取失败且没有可复用的旧数据: ${error.message}`);
  }
}
