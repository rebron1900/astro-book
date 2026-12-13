/**
 * 健康（intervals.icu wellness）数据与每日评级。
 */
import { buildHealthRatings } from '../../lib/health';
import type { HealthDay } from '../../lib/health';

import healthJson from '../../data/health.json';

/** 原始 wellness 序列（时间线只收有身体数据的日子）。 */
export const healthDays = healthJson as unknown as HealthDay[];

// 每日健康评级（0–100 → 5 级）：构建期算一次，卡片按日期取用。
// 基线是「当天之前 28 天的中位数」，所以必须在整天序列上算，不能只看一天。
export const healthRatings = buildHealthRatings(healthDays);
