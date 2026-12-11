/**
 * 友链订阅源（flux）数据，仅供 `/links/` 使用。
 */
import type { FluxEntry, FluxLostFeed } from '../types';

import fluxJson from '../../data/flux.json';
import fluxLostJson from '../../data/flux-lost.json';

export const flux = fluxJson as unknown as FluxEntry[];
export const fluxLost = fluxLostJson as unknown as FluxLostFeed[];
