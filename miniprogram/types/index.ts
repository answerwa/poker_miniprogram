/** 牌局状态 */
export type SessionStatus = 'active' | 'settled';

/** 流水操作类型 */
export type LogType = 'buyin' | 'rebuy' | 'cashout' | 'adjust';

/** 差额平账方式 */
export type DiffAdjustMode = 'manual' | 'equal' | 'profit_ratio';

/** 公用积分分摊方式 */
export type VenueSplitMode = 'equal' | 'profit_ratio';

/** 单名玩家的公用积分分摊明细 */
export interface VenueSplitShare {
  playerId: string;
  playerName: string;
  /** 本人分摊的积分（正数） */
  amount: number;
}

/** 公用积分分摊配置与结果 */
export interface VenueSplitConfig {
  enabled: boolean;
  /** 总分摊积分（自定义） */
  totalAmount: number;
  /** 分摊门槛（0 表示净胜 > 0 的正分玩家参与；正数如 500 表示净胜 >= 500 参与） */
  profitThreshold: number;
  splitMode: VenueSplitMode;
  /** 可选归属玩家 ID；不填则划转至「公用积分池」 */
  payerPlayerId?: string;
  payerName?: string;
  /** 各参与玩家分摊明细 */
  shares: VenueSplitShare[];
}

/** 玩家模型 */
export interface Player {
  id: string;
  name: string;
  /** 累计带入积分 */
  totalBuyIn: number;
  /** 结账剩余积分；未结账时为 null */
  cashOut: number | null;
  /** 是否已完成结账（含提前结账） */
  isCashedOut: boolean;
  /** 牌桌座位号（1 开始，未分座时为 undefined） */
  seatNumber?: number;
}

/** 用于精准撤销（Undo）的操作前状态快照 */
export interface LogUndoSnapshot {
  prevTotalBuyIn: number;
  prevCashOut: number | null;
  prevIsCashedOut: boolean;
}

/** 流水记录模型 */
export interface Log {
  id: string;
  playerId: string;
  playerName: string;
  type: LogType;
  /** 本次变动分值（buyin/rebuy 为带入分，cashout 为结账分，adjust 为调整差值） */
  amount: number;
  timestamp: number;
  /** 撤销时用于精准回滚该玩家状态 */
  snapshot: LogUndoSnapshot;
  /** 是否为交接前的历史流水（只读展示，禁止撤销以免破坏交接基线） */
  locked?: boolean;
}

/** 单条积分划转路径 */
export interface SettlementTransfer {
  fromPlayerId: string;
  fromPlayerName: string;
  toPlayerId: string;
  toPlayerName: string;
  /** 划转积分（正数） */
  amount: number;
}

/** 牌局模型 */
export interface Session {
  id: string;
  title: string;
  /** 盲注级别，如 "1/2"、"2/5" */
  blindLevel: string;
  /** 单手默认积分，如 100 / 200 / 500 */
  baseBuyIn: number;
  status: SessionStatus;
  players: Player[];
  logs: Log[];
  createdAt: number;
  settledAt: number | null;
  /** 结算完成后固化保存的划转方案，便于历史复盘 */
  transfers?: SettlementTransfer[];
  /** 结算时的公用积分分摊记录（可选） */
  venueSplit?: VenueSplitConfig;
  /** 上次转发战况快照时的流水条数（用于未同步变动提醒） */
  lastSharedLogCount?: number;
  /** 上次转发战况快照时的最后一条流水 ID（兼容撤销后再记分场景） */
  lastSharedLastLogId?: string;
}

/** 历史常用玩家库条目 */
export interface FrequentPlayer {
  name: string;
  /** 参与场次计数（用于按常用度排序） */
  playCount: number;
  lastPlayedAt: number;
}

/** 玩家历史战绩单场节点 */
export interface PlayerTrendPoint {
  sessionId: string;
  title: string;
  date: number;
  netScore: number;
  cumulativeNet: number;
}

/** 玩家历史战绩汇总 */
export interface PlayerCareerStats {
  name: string;
  sessionsPlayed: number;
  sessionsWon: number;
  /** 胜率（0 ~ 100，保留 1 位小数） */
  winRate: number;
  /** 历史总净胜分 */
  totalNetScore: number;
  /** 历史累计带入 */
  totalBuyIn: number;
  /** 单场最高盈利 */
  bestSessionNet: number;
  /** 按时间排序的单场盈亏序列 */
  trend: PlayerTrendPoint[];
}

/** 结算汇总状态 */
export interface SettlementSummary {
  totalBuyIn: number;
  totalCashOut: number;
  /** 差额 = totalCashOut - totalBuyIn（正为多水，负为少水） */
  diff: number;
  isBalanced: boolean;
  allCashedOut: boolean;
}
