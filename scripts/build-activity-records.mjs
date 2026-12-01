/**
 * 生成 `src/data/activity-records.json`：/activity/ 页面两个 island 共用的运动记录。
 *
 * 为什么要单独落一份文件：
 * - 直接把 `activities.json`（400 KB+，含 polyline）导进 island，浏览器要下载整份原始数据
 *   才能在客户端算出精简记录；这份文件已经是 compactRecords 的结果（去掉 polyline），
 *   约 86 KB，两个 island 通过同一个模块引用，打包成同一个共享 chunk，只下载一次。
 * - 页面本身仍然服务于构建期 SSR，两份数据来自同一个函数，不会漂移
 *   （tests/lib/activity-records.test.ts 会在跑测试时校验文件与源数据一致）。
 *
 * 用法：`node --experimental-strip-types scripts/build-activity-records.mjs`
 * （`yarn build` 已接在 astro build 之前，日常不用手动跑）
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import activities from '../src/data/activities.json' with { type: 'json' };
import { buildRecords, compactRecords } from '../src/lib/exercise.ts';

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '../src/data/activity-records.json');

const records = compactRecords(buildRecords(activities));
writeFileSync(target, `${JSON.stringify(records)}\n`, 'utf8');
console.log(`activity-records.json: ${records.length} 条，${JSON.stringify(records).length} 字节`);
