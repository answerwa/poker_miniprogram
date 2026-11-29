import type { Log, LogType, Player, Session } from '../types/index';
import { formatScore, roundScore } from './format';

const LOG_TYPE_TO_CODE: Record<LogType, number> = {
  buyin: 0,
  rebuy: 1,
  cashout: 2,
  adjust: 3,
};

const CODE_TO_LOG_TYPE: Record<number, LogType> = {
  0: 'buyin',
  1: 'rebuy',
  2: 'cashout',
  3: 'adjust',
};

/** 极简紧凑序列化结构（控制小程序分享 URL 长度在安全范围内） */
interface CompactSnapshot {
  v: 1;
  t: string;
  bl: string;
  b: number;
  /** 0 = active, 1 = settled */
  s: 0 | 1;
  /** 快照时间戳（秒） */
  ts: number;
  /** [name, totalBuyIn, cashOut | null] */
  p: Array<[string, number, number | null]>;
  /** 最近流水：[playerName, typeCode, amount, tsSec] */
  l: Array<[string, number, number, number]>;
}

export interface DecodedSnapshot {
  title: string;
  blindLevel: string;
  baseBuyIn: number;
  status: 'active' | 'settled';
  snapshotAt: number;
  players: Player[];
  recentLogs: Array<{
    id: string;
    playerName: string;
    type: LogType;
    amount: number;
    timestamp: number;
  }>;
}

const MAX_SHARED_LOGS = 12;

/**
 * 将当前牌局或已结算牌局编码为适合放入小程序分享 path 的紧凑字符串
 */
export function encodeSessionSnapshot(
  session: Session,
  snapshotAt = Date.now()
): string {
  const recentLogs = session.logs.slice(-MAX_SHARED_LOGS);

  const compact: CompactSnapshot = {
    v: 1,
    t: session.title.slice(0, 20),
    bl: session.blindLevel.slice(0, 12),
    b: roundScore(session.baseBuyIn),
    s: session.status === 'settled' ? 1 : 0,
    ts: Math.floor(snapshotAt / 1000),
    p: session.players.map((p) => [
      p.name.slice(0, 12),
      roundScore(p.totalBuyIn),
      p.isCashedOut && p.cashOut !== null ? roundScore(p.cashOut) : null,
    ]),
    l: recentLogs.map((lg: Log) => [
      lg.playerName.slice(0, 12),
      LOG_TYPE_TO_CODE[lg.type] ?? 0,
      roundScore(lg.amount),
      Math.floor(lg.timestamp / 1000),
    ]),
  };

  return encodeURIComponent(JSON.stringify(compact));
}

/**
 * 解析群友点开小程序卡片时传入的快照参数（兼容微信自动解码与未解码两种场景）
 */
export function decodeSessionSnapshot(raw: string | undefined): DecodedSnapshot | null {
  if (!raw || typeof raw !== 'string') return null;

  let parsed: CompactSnapshot | null = null;
  try {
    parsed = JSON.parse(raw) as CompactSnapshot;
  } catch {
    try {
      parsed = JSON.parse(decodeURIComponent(raw)) as CompactSnapshot;
    } catch {
      return null;
    }
  }

  if (
    !parsed ||
    parsed.v !== 1 ||
    !Array.isArray(parsed.p) ||
    typeof parsed.b !== 'number'
  ) {
    return null;
  }

  const players: Player[] = parsed.p.map((tuple, idx) => {
    const [name, totalBuyIn, cashOut] = tuple;
    const hasCashOut = cashOut !== null && cashOut !== undefined;
    return {
      id: `sp_${idx}`,
      name: String(name ?? '玩家'),
      totalBuyIn: roundScore(Number(totalBuyIn) || 0),
      cashOut: hasCashOut ? roundScore(Number(cashOut) || 0) : null,
      isCashedOut: hasCashOut,
    };
  });

  const recentLogs = (Array.isArray(parsed.l) ? parsed.l : []).map((tuple, idx) => {
    const [playerName, typeCode, amount, tsSec] = tuple;
    return {
      id: `sl_${idx}`,
      playerName: String(playerName ?? ''),
      type: CODE_TO_LOG_TYPE[Number(typeCode)] ?? 'buyin',
      amount: roundScore(Number(amount) || 0),
      timestamp: (Number(tsSec) || 0) * 1000,
    };
  });

  return {
    title: String(parsed.t || '德州扑克牌局'),
    blindLevel: String(parsed.bl || '1/2'),
    baseBuyIn: roundScore(parsed.b),
    status: parsed.s === 1 ? 'settled' : 'active',
    snapshotAt: (Number(parsed.ts) || Math.floor(Date.now() / 1000)) * 1000,
    players,
    recentLogs,
  };
}

/**
 * 计算当前牌局距离上次转发战况快照后的未同步变动条数
 */
export function getUnsyncedShareCount(session: Session | null): number {
  if (!session || session.logs.length === 0) return 0;

  if (session.lastSharedLogCount === undefined) {
    return session.logs.length;
  }

  const diffCount = Math.abs(session.logs.length - session.lastSharedLogCount);
  if (diffCount > 0) {
    return diffCount;
  }

  const lastLogId = session.logs[session.logs.length - 1].id;
  if (lastLogId !== (session.lastSharedLastLogId ?? '')) {
    return 1;
  }

  return 0;
}

/**
 * 构造分享卡片配置（标题 + 路径）
 */
export function buildShareCardPayload(session: Session): {
  title: string;
  path: string;
} {
  const totalBuyIn = session.players.reduce((sum, p) => sum + p.totalBuyIn, 0);
  const count = session.players.length;
  const encoded = encodeSessionSnapshot(session);

  const title =
    session.status === 'settled'
      ? `【${session.title}】战报出炉：${count}人 · 总带入 ${formatScore(totalBuyIn)} 分，点击查看划转方案`
      : `【${session.title}】${count}人在桌 · 总带入 ${formatScore(totalBuyIn)} 分，点击查看带入明细`;

  return {
    title,
    path: `/pages/snapshot/snapshot?d=${encoded}`,
  };
}
