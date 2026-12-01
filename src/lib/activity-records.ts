/**
 * /activity/ 两个 island 共用的运动记录。
 *
 * 数据由 `scripts/build-activity-records.mjs` 从 activities.json 生成（= compactRecords），
 * 生成结果随仓库提交；`tests/lib/activity-records.test.ts` 保证它与源数据一致。
 *
 * 为什么不让 island 直接 import activities.json：那是 400 KB+ 的原始数据（含 polyline），
 * 进客户端包会让每个 island 都背上一份；这里只放去掉 polyline 的精简记录，
 * 两个 island 引用同一模块，打包器只会产出一个共享 chunk。
 */
import type { ExerciseRecord } from './exercise';
import data from '../data/activity-records.json';

export const activityRecords: ExerciseRecord[] = data as ExerciseRecord[];
