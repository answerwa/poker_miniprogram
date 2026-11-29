import type {
  FrequentPlayer,
  Log,
  LogType,
  Player,
  Session,
  SettlementTransfer,
  VenueSplitConfig,
} from '../types/index';
import { generateId, getDefaultSessionTitle, roundScore } from './format';
import type { DecodedSnapshot } from './snapshot';

const SCHEMA_VERSION = 1;

const STORAGE_KEYS = {
  SCHEMA_VERSION: 'POKER_SCORER_SCHEMA_VERSION',
  ACTIVE_SESSION: 'POKER_SCORER_ACTIVE_SESSION',
  HISTORY_SESSIONS: 'POKER_SCORER_HISTORY_SESSIONS',
  FREQUENT_PLAYERS: 'POKER_SCORER_FREQUENT_PLAYERS',
} as const;

export interface StorageAdapter {
  get<T>(key: string): T | null;
  set<T>(key: string, value: T): void;
  remove(key: string): void;
}

const wxStorageAdapter: StorageAdapter = {
  get<T>(key: string): T | null {
    try {
      const val = wx.getStorageSync(key);
      if (val === '' || val === undefined || val === null) {
        return null;
      }
      return val as T;
    } catch {
      return null;
    }
  },
  set<T>(key: string, value: T): void {
    try {
      wx.setStorageSync(key, value);
    } catch (err) {
      console.error('[storage] 写入本地缓存失败:', key, err);
    }
  },
  remove(key: string): void {
    try {
      wx.removeStorageSync(key);
    } catch (err) {
      console.error('[storage] 删除本地缓存失败:', key, err);
    }
  },
};

let adapter: StorageAdapter = wxStorageAdapter;

/** 供单元测试注入内存存储适配器 */
export function setStorageAdapter(customAdapter: StorageAdapter): void {
  adapter = customAdapter;
}

/** 初始化本地存储与版本检查 */
export function initStorage(): void {
  const version = adapter.get<number>(STORAGE_KEYS.SCHEMA_VERSION);
  if (version === null) {
    adapter.set(STORAGE_KEYS.SCHEMA_VERSION, SCHEMA_VERSION);
  }
}

/** 读取当前进行中的牌局 */
export function getActiveSession(): Session | null {
  const session = adapter.get<Session>(STORAGE_KEYS.ACTIVE_SESSION);
  if (!session || session.status !== 'active') {
    return null;
  }
  return session;
}

/** 保存当前进行中的牌局 */
export function saveActiveSession(session: Session | null): void {
  if (!session) {
    adapter.remove(STORAGE_KEYS.ACTIVE_SESSION);
  } else {
    adapter.set(STORAGE_KEYS.ACTIVE_SESSION, session);
  }
}

/** 读取全部历史已结算牌局（按结算时间倒序） */
export function getHistorySessions(): Session[] {
  const list = adapter.get<Session[]>(STORAGE_KEYS.HISTORY_SESSIONS);
  if (!Array.isArray(list)) return [];
  return list.sort((a, b) => (b.settledAt ?? b.createdAt) - (a.settledAt ?? a.createdAt));
}

/** 根据 ID 获取单场历史牌局 */
export function getHistorySessionById(sessionId: string): Session | null {
  return getHistorySessions().find((s) => s.id === sessionId) ?? null;
}

/** 删除指定历史牌局 */
export function deleteHistorySession(sessionId: string): Session[] {
  const next = getHistorySessions().filter((s) => s.id !== sessionId);
  adapter.set(STORAGE_KEYS.HISTORY_SESSIONS, next);
  return next;
}

/** 读取历史常用玩家库（按常用次数倒序、最近参与时间倒序） */
export function getFrequentPlayers(): FrequentPlayer[] {
  const list = adapter.get<FrequentPlayer[]>(STORAGE_KEYS.FREQUENT_PLAYERS);
  if (!Array.isArray(list)) return [];
  return list.sort(
    (a, b) => b.playCount - a.playCount || b.lastPlayedAt - a.lastPlayedAt
  );
}

/** 将玩家昵称记录到常用玩家库 */
export function recordFrequentPlayers(names: string[], incrementCount = true): FrequentPlayer[] {
  const now = Date.now();
  const current = getFrequentPlayers();
  const map = new Map<string, FrequentPlayer>();

  for (const fp of current) {
    map.set(fp.name, { ...fp });
  }

  for (const rawName of names) {
    const name = rawName.trim();
    if (!name) continue;
    const existing = map.get(name);
    if (existing) {
      if (incrementCount) {
        existing.playCount += 1;
      }
      existing.lastPlayedAt = now;
    } else {
      map.set(name, {
        name,
        playCount: 1,
        lastPlayedAt: now,
      });
    }
  }

  const next = Array.from(map.values()).sort(
    (a, b) => b.playCount - a.playCount || b.lastPlayedAt - a.lastPlayedAt
  );
  adapter.set(STORAGE_KEYS.FREQUENT_PLAYERS, next);
  return next;
}

/** 从常用玩家库中移除指定昵称 */
export function removeFrequentPlayer(name: string): FrequentPlayer[] {
  const next = getFrequentPlayers().filter((fp) => fp.name !== name);
  adapter.set(STORAGE_KEYS.FREQUENT_PLAYERS, next);
  return next;
}

export interface CreateSessionParams {
  title?: string;
  blindLevel: string;
  baseBuyIn: number;
  initialPlayerNames?: string[];
}

/** 创建并持久化新牌局 */
export function createSession(params: CreateSessionParams): Session {
  const now = Date.now();
  const baseBuyIn = roundScore(params.baseBuyIn);
  const title = (params.title ?? '').trim() || getDefaultSessionTitle(now);
  const blindLevel = params.blindLevel.trim() || '1/2';

  const players: Player[] = [];
  const logs: Log[] = [];
  const seenNames = new Set<string>();

  for (const rawName of params.initialPlayerNames ?? []) {
    const name = rawName.trim();
    if (!name || seenNames.has(name)) continue;
    seenNames.add(name);

    const player: Player = {
      id: generateId('pl'),
      name,
      totalBuyIn: baseBuyIn,
      cashOut: null,
      isCashedOut: false,
    };
    players.push(player);

    logs.push({
      id: generateId('lg'),
      playerId: player.id,
      playerName: player.name,
      type: 'buyin',
      amount: baseBuyIn,
      timestamp: now,
      snapshot: {
        prevTotalBuyIn: 0,
        prevCashOut: null,
        prevIsCashedOut: false,
      },
    });
  }

  const session: Session = {
    id: generateId('ss'),
    title,
    blindLevel,
    baseBuyIn,
    status: 'active',
    players,
    logs,
    createdAt: now,
    settledAt: null,
  };

  saveActiveSession(session);
  if (players.length > 0) {
    recordFrequentPlayers(
      players.map((p) => p.name),
      false
    );
  }
  return session;
}

/** 牌局进行中新增玩家入座 */
export function addPlayerToActiveSession(
  rawName: string,
  initialBuyIn?: number
): { session: Session | null; error?: string } {
  const session = getActiveSession();
  if (!session) return { session: null, error: '当前没有进行中的牌局' };

  const name = rawName.trim();
  if (!name) return { session, error: '请输入玩家昵称' };
  if (session.players.some((p) => p.name === name)) {
    return { session, error: `玩家「${name}」已在牌桌中` };
  }

  const buyIn = roundScore(
    initialBuyIn !== undefined ? initialBuyIn : session.baseBuyIn
  );
  if (buyIn < 0) return { session, error: '带入积分不能为负数' };

  const player: Player = {
    id: generateId('pl'),
    name,
    totalBuyIn: buyIn,
    cashOut: null,
    isCashedOut: false,
  };

  const nextLogs = [...session.logs];
  if (buyIn > 0) {
    nextLogs.push({
      id: generateId('lg'),
      playerId: player.id,
      playerName: player.name,
      type: 'buyin',
      amount: buyIn,
      timestamp: Date.now(),
      snapshot: {
        prevTotalBuyIn: 0,
        prevCashOut: null,
        prevIsCashedOut: false,
      },
    });
  }

  const nextSession: Session = {
    ...session,
    players: [...session.players, player],
    logs: nextLogs,
  };

  saveActiveSession(nextSession);
  recordFrequentPlayers([name], false);
  return { session: nextSession };
}

/** 为指定玩家追加带入（+1手 / +0.5手 / 自定义带入） */
export function recordPlayerBuyIn(
  playerId: string,
  amount: number
): Session | null {
  const session = getActiveSession();
  if (!session) return null;

  const delta = roundScore(amount);
  if (delta <= 0) return session;

  const target = session.players.find((p) => p.id === playerId);
  if (!target) return session;

  const logType: LogType = target.totalBuyIn === 0 ? 'buyin' : 'rebuy';
  const log: Log = {
    id: generateId('lg'),
    playerId: target.id,
    playerName: target.name,
    type: logType,
    amount: delta,
    timestamp: Date.now(),
    snapshot: {
      prevTotalBuyIn: target.totalBuyIn,
      prevCashOut: target.cashOut,
      prevIsCashedOut: target.isCashedOut,
    },
  };

  const nextPlayers = session.players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          totalBuyIn: roundScore(p.totalBuyIn + delta),
          // 若提前结账的玩家再次带入，自动恢复为进行中状态
          isCashedOut: false,
          cashOut: null,
        }
      : p
  );

  const nextSession: Session = {
    ...session,
    players: nextPlayers,
    logs: [...session.logs, log],
  };

  saveActiveSession(nextSession);
  return nextSession;
}

/** 记录玩家提前结账 */
export function recordPlayerCashOut(
  playerId: string,
  cashOutAmount: number
): Session | null {
  const session = getActiveSession();
  if (!session) return null;

  const finalScore = roundScore(cashOutAmount);
  if (finalScore < 0) return session;

  const target = session.players.find((p) => p.id === playerId);
  if (!target) return session;

  const log: Log = {
    id: generateId('lg'),
    playerId: target.id,
    playerName: target.name,
    type: 'cashout',
    amount: finalScore,
    timestamp: Date.now(),
    snapshot: {
      prevTotalBuyIn: target.totalBuyIn,
      prevCashOut: target.cashOut,
      prevIsCashedOut: target.isCashedOut,
    },
  };

  const nextPlayers = session.players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          cashOut: finalScore,
          isCashedOut: true,
        }
      : p
  );

  const nextSession: Session = {
    ...session,
    players: nextPlayers,
    logs: [...session.logs, log],
  };

  saveActiveSession(nextSession);
  return nextSession;
}

/** 判断当前牌局是否存在可撤销的流水（交接前锁定流水不可撤销） */
export function canUndoActiveSession(session: Session | null): boolean {
  if (!session || session.logs.length === 0) return false;
  const top = session.logs[session.logs.length - 1];
  return !top.locked;
}

/** 基于流水日志栈顶，撤销最近一条未锁定的记分操作 */
export function undoLastAction(): {
  session: Session | null;
  undoneLog: Log | null;
} {
  const session = getActiveSession();
  if (!session || !canUndoActiveSession(session)) {
    return { session, undoneLog: null };
  }

  const nextLogs = [...session.logs];
  const lastLog = nextLogs.pop()!;

  const nextPlayers = session.players.map((p) => {
    if (p.id !== lastLog.playerId) return p;
    return {
      ...p,
      totalBuyIn: lastLog.snapshot.prevTotalBuyIn,
      cashOut: lastLog.snapshot.prevCashOut,
      isCashedOut: lastLog.snapshot.prevIsCashedOut,
    };
  });

  const nextSession: Session = {
    ...session,
    players: nextPlayers,
    logs: nextLogs,
  };

  saveActiveSession(nextSession);
  return { session: nextSession, undoneLog: lastLog };
}

/** 移除带入为 0 且无流水依赖的玩家（用于误加玩家清理） */
export function removePlayerFromActiveSession(playerId: string): Session | null {
  const session = getActiveSession();
  if (!session) return null;

  const nextSession: Session = {
    ...session,
    players: session.players.filter((p) => p.id !== playerId),
    logs: session.logs.filter((l) => l.playerId !== playerId),
  };

  saveActiveSession(nextSession);
  return nextSession;
}

/** 确认结算：固化最终积分与划转方案，归档至历史战绩并清空当前牌局 */
export function settleActiveSession(
  finalPlayers: Player[],
  transfers: SettlementTransfer[],
  adjustLogAmount?: number,
  venueSplit?: VenueSplitConfig
): Session | null {
  const session = getActiveSession();
  if (!session) return null;

  const now = Date.now();
  const nextLogs = [...session.logs];

  if (adjustLogAmount && adjustLogAmount !== 0) {
    nextLogs.push({
      id: generateId('lg'),
      playerId: 'system',
      playerName: '系统平账',
      type: 'adjust',
      amount: roundScore(adjustLogAmount),
      timestamp: now,
      snapshot: {
        prevTotalBuyIn: 0,
        prevCashOut: null,
        prevIsCashedOut: true,
      },
    });
  }

  const settledSession: Session = {
    ...session,
    status: 'settled',
    settledAt: now,
    players: finalPlayers.map((p) => ({
      ...p,
      cashOut: roundScore(p.cashOut ?? 0),
      isCashedOut: true,
    })),
    logs: nextLogs,
    transfers,
    venueSplit:
      venueSplit && venueSplit.enabled && venueSplit.shares.length > 0
        ? venueSplit
        : undefined,
  };

  const history = getHistorySessions();
  adapter.set(STORAGE_KEYS.HISTORY_SESSIONS, [settledSession, ...history]);
  saveActiveSession(null);
  recordFrequentPlayers(
    settledSession.players.map((p) => p.name),
    true
  );

  return settledSession;
}

/** 记录当前牌局已转发战况快照，用于清零「未同步变动」提醒 */
export function markActiveSessionShared(): Session | null {
  const session = getActiveSession();
  if (!session) return null;

  const lastLogId =
    session.logs.length > 0 ? session.logs[session.logs.length - 1].id : '';
  const nextSession: Session = {
    ...session,
    lastSharedLogCount: session.logs.length,
    lastSharedLastLogId: lastLogId,
  };
  saveActiveSession(nextSession);
  return nextSession;
}

/** 从战况快照导入并接手为本地进行中牌局（用于原记分人提前离场移交） */
export function importActiveSessionFromSnapshot(
  decoded: DecodedSnapshot
): Session {
  const now = Date.now();
  const players: Player[] = decoded.players.map((p) => ({
    id: generateId('pl'),
    name: p.name.trim() || '玩家',
    totalBuyIn: roundScore(p.totalBuyIn),
    cashOut: p.isCashedOut && p.cashOut !== null ? roundScore(p.cashOut) : null,
    isCashedOut: Boolean(p.isCashedOut && p.cashOut !== null),
  }));

  const nameToPlayerId = new Map<string, string>();
  players.forEach((p) => nameToPlayerId.set(p.name, p.id));

  // 保留交接前的近期流水用于核对，同时标记为 locked 防止误撤销破坏交接基线
  const logs: Log[] = decoded.recentLogs.map((lg) => ({
    id: generateId('lg'),
    playerId: nameToPlayerId.get(lg.playerName) ?? 'imported',
    playerName: lg.playerName,
    type: lg.type,
    amount: roundScore(lg.amount),
    timestamp: lg.timestamp || now,
    snapshot: {
      prevTotalBuyIn: 0,
      prevCashOut: null,
      prevIsCashedOut: false,
    },
    locked: true,
  }));

  const lastLogId = logs.length > 0 ? logs[logs.length - 1].id : '';
  const session: Session = {
    id: generateId('ss'),
    title: decoded.title.trim() || getDefaultSessionTitle(now),
    blindLevel: decoded.blindLevel.trim() || '1/2',
    baseBuyIn: roundScore(decoded.baseBuyIn),
    status: 'active',
    players,
    logs,
    createdAt: decoded.snapshotAt || now,
    settledAt: null,
    lastSharedLogCount: logs.length,
    lastSharedLastLogId: lastLogId,
  };

  saveActiveSession(session);
  if (players.length > 0) {
    recordFrequentPlayers(
      players.map((p) => p.name),
      false
    );
  }
  return session;
}

/** 放弃当前未结算牌局 */
export function abandonActiveSession(): void {
  saveActiveSession(null);
}
