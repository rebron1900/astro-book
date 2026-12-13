/**
 * 微博客（Memos）数据。
 *
 * 隐私边界（M1）：来源侧（scripts/sync-data.mjs）落地前已过滤，这里再滤一次做双保险。
 * 即使有人手工把非公开条目塞回 memos.json，时间线 / 搜索 / RSS / /now 也拿不到。
 * 放开范围只能通过 MEMOS_PUBLISH_VISIBILITIES 显式配置，默认仅 PUBLIC。
 */
import type { Memo } from '../types';
import { filterPublishableMemos, parseMemoVisibilities } from '../../lib/privacy';

import memosJson from '../../data/memos.json';

const memoVisibilities = parseMemoVisibilities(import.meta.env.MEMOS_PUBLISH_VISIBILITIES);

export const publicMemos: Memo[] = filterPublishableMemos(memosJson as Memo[], memoVisibilities);

/** 首页 Now 组件需要最新一条 memo。 */
export const memos = publicMemos.slice(0, 1);
