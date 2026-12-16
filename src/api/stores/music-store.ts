/**
 * 音乐（ListenBrainz 公开收听记录）每日歌单。
 */
import type { MusicDay } from '../../lib/music';

import musicJson from '../../data/music.json';

export const musicDays = musicJson as unknown as MusicDay[];
