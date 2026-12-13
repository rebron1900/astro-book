/**
 * 影视（Emby）观看记录：时间线的「观影」栏目数据源。
 */
import type { EmbyEntry } from '../../lib/emby';

import embyJson from '../../data/emby.json';

export const embyEntries = embyJson as unknown as EmbyEntry[];
