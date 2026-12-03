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

const SCHEMA_VERSION = 2;

const STORAGE_KEYS = {
  SCHEMA_VERSION: 'POKER_SCORER_SCHEMA_VERSION',
  /** 旧版本单活动局存储键，仅用于升级迁移 */
  LEGACY_ACTIVE_SESSION: 'POKER_SCORER_ACTIVE_SESSION',
  ACTIVE_SESSIONS: 'POKER_SCORER_ACTIVE_SESSIONS',
  CURRENT_ACTIVE_ID: 'POKER_SCORER_CURRENT_ACTIVE_ID',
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

function readActiveSessions(): Session[] {
  const list = adapter.get<Session[]>(STORAGE_KEYS.ACTIVE_SESSIONS);
  if (!Array.isArray(list)) return [];
  return list.filter((s) => s && s.status === 'active');
}

function writeActiveSessions(list: Session[]): void {
  adapter.set(STORAGE_KEYS.ACTIVE_SESSIONS, list);
}

function readCurrentActiveId(): string | null {
  const id = adapter.get<string>(STORAGE_KEYS.CURRENT_ACTIVE_ID);
  return typeof id === 'string' && id ? id : null;
}

function writeCurrentActiveId(id: string | null): void {
  if (id) {
    adapter.set(STORAGE_KEYS.CURRENT_ACTIVE_ID, id);
  } else {
    adapter.remove(STORAGE_KEYS.CURRENT_ACTIVE_ID);
  }
}

function pickCurrentActiveId(list: Session[]): string | null {
  const currentId = readCurrentActiveId();
  if (currentId && list.some((s) => s.id === currentId)) return currentId;
  return list.length > 0 ? list[0].id : null;
}

/** 初始化本地存储与版本检查；旧版单活动局会自动迁移为多活动局列表 */
export function initStorage(): void {
  const version = adapter.get<number>(STORAGE_KEYS.SCHEMA_VERSION);
  if (version !== SCHEMA_VERSION) {
    let list = readActiveSessions();
    // 尚未建立多局列表时，把旧的单局记录迁进来
    if (adapter.get<Session[]>(STORAGE_KEYS.ACTIVE_SESSIONS) === null) {
      const legacy = adapter.get<Session>(STORAGE_KEYS.LEGACY_ACTIVE_SESSION);
      if (legacy && legacy.status === 'active') list = [legacy];
      adapter.remove(STORAGE_KEYS.LEGACY_ACTIVE_SESSION);
    }
    writeActiveSessions(list);
    writeCurrentActiveId(pickCurrentActiveId(list));
    adapter.set(STORAGE_KEYS.SCHEMA_VERSION, SCHEMA_VERSION);
  } else {
    const list = readActiveSessions();
    writeCurrentActiveId(pickCurrentActiveId(list));
  }
}

/** 读取全部进行中的对局（当前正在打开的那场排在最前） */
export function getActiveSessions(): Session[] {
  const list = readActiveSessions();
  const currentId = readCurrentActiveId();
  return list.sort((a, b) => {
    if (a.id === currentId) return -1;
    if (b.id === currentId) return 1;
    return b.createdAt - a.createdAt;
  });
}

/** 当前正在打开的活动局 ID */
export function getCurrentActiveSessionId(): string | null {
  const list = readActiveSessions();
  return pickCurrentActiveId(list);
}

/** 按 ID 读取某一场进行中的对局 */
export function getActiveSessionById(sessionId: string): Session | null {
  return readActiveSessions().find((s) => s.id === sessionId) ?? null;
}

/** 切换到指定进行中对局，切换后所有记分操作都作用于该局 */
export function switchActiveSession(sessionId: string): Session | null {
  const target = getActiveSessionById(sessionId);
  if (!target) return null;
  writeCurrentActiveId(target.id);
  return target;
}

/** 读取当前正在打开的对局 */
export function getActiveSession(): Session | null {
  const list = readActiveSessions();
  const currentId = pickCurrentActiveId(list);
  if (!currentId) return null;
  return list.find((s) => s.id === currentId) ?? null;
}

/**
 * 保存当前对局；传入 null 表示关闭当前局（不是关闭全部）。
 * 所有记分/结算函数仍只作用于“当前打开的那一局”。
 */
export function saveActiveSession(session: Session | null): void {
  if (!session) {
    const current = getActiveSession();
    if (!current) return;
    const next = readActiveSessions().filter((s) => s.id !== current.id);
    writeActiveSessions(next);
    writeCurrentActiveId(next.length > 0 ? next[0].id : null);
    return;
  }

  const list = readActiveSessions();
  const index = list.findIndex((s) => s.id === session.id);
  if (index >= 0) {
    list[index] = session;
  } else {
    list.unshift(session);
  }
  writeActiveSessions(list);
  writeCurrentActiveId(session.id);
}

/** 关闭指定进行中对局；不传则关闭当前局 */
export function closeActiveSession(sessionId?: string): void {
  const targetId = sessionId ?? getCurrentActiveSessionId();
  if (!targetId) return;
  const next = readActiveSessions().filter((s) => s.id !== targetId);
  writeActiveSessions(next);
  if (readCurrentActiveId() === targetId) {
    writeCurrentActiveId(next.length > 0 ? next[0].id : null);
  }
}

/** 读取全部历史已结算对局（按结算时间倒序） */
export function getHistorySessions(): Session[] {
  const list = adapter.get<Session[]>(STORAGE_KEYS.HISTORY_SESSIONS);
  if (!Array.isArray(list)) return [];
  return list.sort((a, b) => (b.settledAt ?? b.createdAt) - (a.settledAt ?? a.createdAt));
}

/** 根据 ID 获取单场历史对局 */
export function getHistorySessionById(sessionId: string): Session | null {
  return getHistorySessions().find((s) => s.id === sessionId) ?? null;
}

/** 删除指定历史对局 */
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

/** 创建并持久化新对局 */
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

function sortPlayersBySeat(players: Player[]): Player[] {
  const activeSeated = players
    .filter((p) => !p.isCashedOut && typeof p.seatNumber === 'number')
    .sort((a, b) => (a.seatNumber ?? 0) - (b.seatNumber ?? 0));
  const activeUnseated = players.filter(
    (p) => !p.isCashedOut && typeof p.seatNumber !== 'number'
  );
  const cashedOut = players.filter((p) => p.isCashedOut);
  return [...activeSeated, ...activeUnseated, ...cashedOut];
}

/** 对局进行中新增玩家入座（若本局已分过座，自动随机分配空位或插入下家） */
export function addPlayerToActiveSession(
  rawName: string,
  initialBuyIn?: number
): { session: Session | null; error?: string; assignedSeatMessage?: string } {
  const session = getActiveSession();
  if (!session) return { session: null, error: '当前没有进行中的对局' };

  const name = rawName.trim();
  if (!name) return { session, error: '请输入玩家昵称' };
  if (session.players.some((p) => p.name === name)) {
    return { session, error: `玩家「${name}」已在桌面中` };
  }

  const buyIn = roundScore(
    initialBuyIn !== undefined ? initialBuyIn : session.baseBuyIn
  );
  if (buyIn < 0) return { session, error: '带入积分不能为负数' };

  let existingPlayers = session.players.map((p) => ({ ...p }));
  let assignedSeat: number | undefined;
  let assignedSeatMessage: string | undefined;

  const activeSeated = existingPlayers
    .filter((p) => !p.isCashedOut && typeof p.seatNumber === 'number')
    .sort((a, b) => (a.seatNumber ?? 0) - (b.seatNumber ?? 0));

  if (activeSeated.length > 0) {
    const occupiedSet = new Set(activeSeated.map((p) => p.seatNumber as number));
    const maxSeat = Math.max(
      ...existingPlayers.map((p) => p.seatNumber ?? 0),
      activeSeated.length
    );

    const vacantSeats: number[] = [];
    for (let s = 1; s <= maxSeat; s += 1) {
      if (!occupiedSet.has(s)) {
        vacantSeats.push(s);
      }
    }

    if (vacantSeats.length > 0) {
      // 优先从已空出的座位号中随机分配
      const pickIdx = Math.floor(Math.random() * vacantSeats.length);
      assignedSeat = vacantSeats[pickIdx];
      assignedSeatMessage = `${name} 随机入座：${assignedSeat}号位（空位补入）`;
    } else {
      // 全员在桌无空位：随机抽取一位在桌玩家，安排在其下家位置
      const anchorIdx = Math.floor(Math.random() * activeSeated.length);
      const anchor = activeSeated[anchorIdx];
      const anchorSeat = anchor.seatNumber as number;
      const insertSeat = anchorSeat + 1;

      existingPlayers = existingPlayers.map((p) => {
        if (!p.isCashedOut && typeof p.seatNumber === 'number' && p.seatNumber >= insertSeat) {
          return { ...p, seatNumber: p.seatNumber + 1 };
        }
        return p;
      });

      assignedSeat = insertSeat;
      assignedSeatMessage = `${name} 随机入座：${insertSeat}号位（${anchor.name} 下家）`;
    }
  }

  const player: Player = {
    id: generateId('pl'),
    name,
    totalBuyIn: buyIn,
    cashOut: null,
    isCashedOut: false,
    ...(assignedSeat !== undefined ? { seatNumber: assignedSeat } : {}),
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

  const combinedPlayers = [...existingPlayers, player];
  const nextSession: Session = {
    ...session,
    players:
      assignedSeat !== undefined
        ? sortPlayersBySeat(combinedPlayers)
        : combinedPlayers,
    logs: nextLogs,
  };

  saveActiveSession(nextSession);
  recordFrequentPlayers([name], false);
  return { session: nextSession, assignedSeatMessage };
}

/** 使用 Fisher-Yates 洗牌算法，为当前所有在桌玩家随机分配 1..M 号座位并按座位排序 */
export function randomizeActiveSessionSeats(): {
  session: Session | null;
  seatList: Array<{ seatNumber: number; name: string }>;
} {
  const session = getActiveSession();
  if (!session) return { session: null, seatList: [] };

  const activePlayers = session.players
    .filter((p) => !p.isCashedOut)
    .map((p) => ({ ...p }));
  const cashedOutPlayers = session.players
    .filter((p) => p.isCashedOut)
    .map((p) => ({ ...p, seatNumber: undefined }));

  if (activePlayers.length < 2) {
    return { session, seatList: [] };
  }

  // Fisher-Yates 均匀随机洗牌
  for (let i = activePlayers.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = activePlayers[i];
    activePlayers[i] = activePlayers[j];
    activePlayers[j] = tmp;
  }

  const seatedActive = activePlayers.map((p, idx) => ({
    ...p,
    seatNumber: idx + 1,
  }));

  const nextSession: Session = {
    ...session,
    players: [...seatedActive, ...cashedOutPlayers],
  };

  saveActiveSession(nextSession);
  return {
    session: nextSession,
    seatList: seatedActive.map((p) => ({
      seatNumber: p.seatNumber as number,
      name: p.name,
    })),
  };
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

/** 判断当前对局是否存在可撤销的流水（交接前锁定流水不可撤销） */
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

/** 确认结算：固化最终积分与划转方案，归档至历史战绩并清空当前对局 */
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

/** 记录当前对局已转发战况快照，用于清零「未同步变动」提醒 */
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

/** 从战况快照导入并接手为本地进行中对局（用于原记分人提前离场移交） */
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

/** 放弃当前未结算对局 */
export function abandonActiveSession(): void {
  saveActiveSession(null);
}
