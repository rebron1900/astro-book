/**
 * 构建期增量缓存键（Astro 7 `experimental.incrementalBuild`）的内容指纹工具。
 *
 * 注意：仅在 `getStaticPaths()` 中调用，不要在客户端脚本里引用。
 */
import { createHash } from 'node:crypto';

/** 对任意可序列化值取稳定短 SHA-1（20 hex chars）。 */
export function cacheDigest(value: unknown): string {
    return createHash('sha1').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 20);
}
