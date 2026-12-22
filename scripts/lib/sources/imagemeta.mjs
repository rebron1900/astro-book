/**
 * 图片尺寸索引来源模块（模块化试点）。
 *
 * 1. Ghost 内容里引用到的 cdn.1900.live 图片逐张取尺寸（cdn 的 `!exif` 接口）；
 * 2. Memos 动态里的图片（social.1900.live → s3.996288.xyz）用 Range 取前 64 KB 头字节自己解析；
 * 结果统一落地 src/data/image-meta.json，构建期 RemotePicture / LedgerMemo 直接读本地 JSON（零网络），
 * 避免图片加载后的布局抖动（随记图片组「先横后竖」就是缺这一步）。
 *
 * 约定：
 * - 导入无副作用；不读 env；不写盘（只返回 dataset）；
 * - 输入是上一个源产出的 ghost.json / memos.json，通过 ctx.readData 读取，不直接碰文件系统；
 * - 已有 size_* 记录视为缓存，只补缺失项；error_* 也有保质期（7 天），过期后重试，避免一次失败永久缺尺寸。
 *   同一输入重复运行仍是幂等的（失败的项只刷新时间戳）。
 */
import { parseImageSize } from '../image-size.mjs';

const CDN_PREFIX = 'https://cdn.1900.live/';
// Memos 的资源经由对象存储提供；组件里也是把 social.1900.live 改写成这个前缀后取图
const MEMOS_PREFIX = 'https://social.1900.live/fileserver/';
const R2_PREFIX = 'https://s3.996288.xyz/';
// 相册桶 astro-photos-public 的公网域名；旧 Ghost 附件转存到 blog/legacy/ 后就是这个前缀
const R2_PHOTOS_PREFIX = 'https://photos.996288.xyz/';
const R2_PREFIXES = [R2_PREFIX, R2_PHOTOS_PREFIX];
const CONCURRENCY = 10;
// 只取文件头：JPEG 的 EXIF+SOF 通常在前几 KB，64 KB 覆盖绝大多数；解析不到再用 512 KB 补一次
const MEMO_RANGE_BYTES = 64 * 1024;
const MEMO_RETRY_RANGE_BYTES = 512 * 1024;
// 失败条目也要有保质期：一次抢限流/超时就被永久记住的话，那张图以后永远没有尺寸（构建期会抖一下）。
// 7 天后再试一次；成功就换成 size_* 并删掉 error_*，仍失败就刷新时间戳继续等下一轮。
const ERROR_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

export const meta = {
    id: 'imagemeta',
    optional: false,
    credentials: [],
    optionalCredentials: [],
    datasets: ['imagemeta.sizes'],
    datasetVersions: { 'imagemeta.sizes': 1 },
    description: '图片尺寸索引（src/data/image-meta.json）：Ghost 走 !exif，Memos 走 Range 头字节解析'
};

/** 收集 Ghost 文章/页面里出现的图片 URL（feature_image + 正文 img）。 */
export function collectImageUrls(ghost) {
    const urls = new Set();
    const entries = [...(ghost?.posts || []), ...(ghost?.pages || [])];
    for (const entry of entries) {
        if (entry.feature_image) urls.add(entry.feature_image);
        if (entry.html) {
            const re = /<img[^>]+src=["']([^"']+)["']/g;
            let match;
            while ((match = re.exec(entry.html)) !== null) urls.add(match[1]);
        }
    }
    return [...urls];
}

/** Memos 动态里的图片地址（统一写成对象存储前缀，和构建期取的是同一把 key）。 */
export function collectMemoImageUrls(memos) {
    const urls = new Set();
    for (const memo of Array.isArray(memos) ? memos : []) {
        for (const resource of memo?.resourceList || []) {
            if (!resource || resource.type !== 'image') continue;
            const url = resource.externalLink || resource.link || resource.filename;
            if (!url) continue;
            if (url.startsWith(MEMOS_PREFIX)) urls.add(R2_PREFIX + url.slice(MEMOS_PREFIX.length));
            else if (R2_PREFIXES.some((prefix) => url.startsWith(prefix))) urls.add(url);
        }
    }
    return [...urls];
}

export async function collect(ctx) {
    const ghost = ctx.readData('ghost.json');
    if (!ghost) throw new Error('缺少 src/data/ghost.json，无法生成图片尺寸索引');

    const urls = collectImageUrls(ghost);
    const memos = ctx.readData('memos.json') || [];
    const memoUrls = collectMemoImageUrls(memos);
    const existing = ctx.readData('image-meta.json') || {};
    const cdnUrls = urls.filter((url) => url.startsWith(CDN_PREFIX));
    // R2（s3.996288.xyz / photos.996288.xyz）：Ghost/文章正文里的 R2 图片与 Memos 图片一起走 Range 头字节解析
    const r2GhostUrls = urls.filter((url) => R2_PREFIXES.some((prefix) => url.startsWith(prefix)));
    const r2Urls = [...new Set([...r2GhostUrls, ...memoUrls])];
    const now = Date.now();
    const needsFetch = (url) => {
        if (existing[`size_${url}`]) return false;
        const errorEntry = existing[`error_${url}`];
        if (!errorEntry) return true;
        const recordedAt = Number(errorEntry.timestamp);
        // 时间戳缺失/非数字视为陈旧：宁可多试一次，也不要永久缺尺寸
        return !Number.isFinite(recordedAt) || now - recordedAt > ERROR_RETRY_MS;
    };
    const toFetch = cdnUrls.filter(needsFetch);
    const memoToFetch = r2Urls.filter(needsFetch);
    ctx.log(`[imagemeta] 共 ${cdnUrls.length} 张 cdn 图片，需新获取 ${toFetch.length} 张`);
    ctx.log(`[imagemeta] 共 ${r2Urls.length} 张 R2 图片（含 Ghost s3/photos ${new Set(r2GhostUrls).size} 张 / Memos ${memoUrls.length} 张），需新获取 ${memoToFetch.length} 张`);

    let fetched = 0;
    for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
        const batch = toFetch.slice(i, i + CONCURRENCY);
        await Promise.all(
            batch.map(async (url) => {
                try {
                    const meta = await ctx.fetchJson(`${encodeURI(url)}!exif`, {}, 10000);
                    existing[`size_${url}`] = { width: meta.width, height: meta.height };
                    delete existing[`error_${url}`];
                } catch (error) {
                    existing[`error_${url}`] = { timestamp: Date.now(), error: error.message };
                }
                fetched += 1;
            })
        );
        if (toFetch.length > CONCURRENCY) ctx.log(`[imagemeta] 进度 ${fetched}/${toFetch.length}`);
    }

    let fetchedMemo = 0;
    for (let i = 0; i < memoToFetch.length; i += CONCURRENCY) {
        const batch = memoToFetch.slice(i, i + CONCURRENCY);
        await Promise.all(
            batch.map(async (url) => {
                try {
                    const size = await fetchMemoImageSize(ctx, url);
                    if (!size) throw new Error('图片头字节里没有可识别的尺寸');
                    existing[`size_${url}`] = size;
                    delete existing[`error_${url}`];
                } catch (error) {
                    existing[`error_${url}`] = { timestamp: Date.now(), error: error.message };
                }
                fetchedMemo += 1;
            })
        );
        if (memoToFetch.length > CONCURRENCY) ctx.log(`[imagemeta] R2 进度 ${fetchedMemo}/${memoToFetch.length}`);
    }

    return { outputs: [{ dataset: 'imagemeta.sizes', data: existing, complete: true }] };
}

/** Range 取文件头 → 解析像素尺寸；64 KB 解析不到时用 512 KB 再试一次。 */
async function fetchMemoImageSize(ctx, url) {
    for (const limit of [MEMO_RANGE_BYTES, MEMO_RETRY_RANGE_BYTES]) {
        const result = await ctx.fetchBinary(url, { headers: { Range: `bytes=0-${limit - 1}` } }, 20000);
        if (!result.ok || !result.bytes) throw new Error(`HTTP ${result.status}${result.statusText ? ` ${result.statusText}` : ''}`);
        const size = parseImageSize(result.bytes);
        if (size) return size;
        // 已经是整份文件（没走到 206）就没必要再要更大的范围
        if (result.bytes.length < limit) break;
    }
    return null;
}
