/**
 * 管理台领域控制器共享的轻量类型别名（避免相互引用整份控制器造成环依赖）。
 */
export type BusyOp = 'login' | 'photo' | 'album' | 'publish' | 'backup' | 'restore' | 'health';
export type ToastKind = 'info' | 'error';
export type RatingsMap = Record<string, { avg: number; count: number }>;
