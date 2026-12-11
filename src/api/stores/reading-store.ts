/**
 * 阅读（modureader）数据：已按 MIN_DAY_SECONDS 过滤后的口径。
 */
import type { ReadingData } from '../../lib/reading';

import readingJson from '../../data/reading.json';

/** 阅读汇总（页头总览与时间线侧栏用）。 */
export const reading = readingJson as unknown as ReadingData;
