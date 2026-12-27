/** 足迹地图聚合、3D 视角与 tooltip 参数 */
export const CLUSTER_RADIUS = 46;
export const CLUSTER_MAX_ZOOM = 15;
/** 基础俯仰：足迹只需看清大概位置和周边地形，不学运动页贴脸看轨迹 */
export const TILT_PITCH = 28;
/** 合并页的小地图：压低俯仰，减少近景山体挡住标点 */
export const COMPACT_TILT_PITCH = 20;
/** 激活标点固定缩放：足迹只交代大概位置，不学运动地图贴脸看轨迹 */
export const FOCUS_ZOOM = 11.4;
export const TILT_BEARING = -20;
/** 旋转开始时其余标点的淡出时长；淡完才摘出 DOM（摘掉的元素不再参与每帧定位） */
export const MARKER_RECEDE_MS = 200;
/** tooltip 悬停延迟：进得快一点，出得慢一点，鼠标扫过一排标点不会闪 */
export const TIP_SHOW_DELAY = 70;
export const TIP_HIDE_DELAY = 150;
