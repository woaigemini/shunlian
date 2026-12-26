/**
 * 专属桥接层统一出口：底盘与炮塔（及炮台转盘探测器）相接的唯一入口。
 * 外部界面 / 玩法层若需要组装“底盘 + 炮塔（+ 探测器）”，只 import 本目录即可。
 */
export * from './contracts';
export * from './chassisTurretBridge';
export * from './chassisDetectorBridge';
