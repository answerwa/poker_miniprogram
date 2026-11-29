import type {
  DiffAdjustMode,
  Player,
  Session,
  SettlementSummary,
  SettlementTransfer,
} from '../types/index';
import {
  SCORE_SCALE,
  formatDateTime,
  formatHands,
  formatScore,
  formatSignedScore,
  roundScore,
} from './format';

interface BalanceNode {
  playerId: string;
  playerName: string;
  /** 放大 SCORE_SCALE 倍后的整数分值 */
  scaledAmount: number;
}

/**
 * 汇总当前牌局的带入、剩余积分与平账差额
 */
export function calculateSettlementSummary(players: Player[]): SettlementSummary {
  let buyInScaled = 0;
  let cashOutScaled = 0;
  let allCashedOut = players.length > 0;

  for (const p of players) {
    buyInScaled += Math.round(p.totalBuyIn * SCORE_SCALE);
    if (p.cashOut === null || Number.isNaN(p.cashOut)) {
      allCashedOut = false;
    } else {
      cashOutScaled += Math.round(p.cashOut * SCORE_SCALE);
    }
  }

  const diffScaled = cashOutScaled - buyInScaled;
  return {
    totalBuyIn: buyInScaled / SCORE_SCALE,
    totalCashOut: cashOutScaled / SCORE_SCALE,
    diff: diffScaled / SCORE_SCALE,
    isBalanced: diffScaled === 0,
    allCashedOut,
  };
}

/**
 * 按指定策略自动抹平差额（多水/少水），返回调整后的新玩家数组。
 * 保证调整后 Σ(cashOut) === Σ(totalBuyIn) 严格成立。
 */
export function applyDiffAdjustment(
  players: Player[],
  mode: DiffAdjustMode
): Player[] {
  const cloned = players.map((p) => ({ ...p }));
  if (mode === 'manual' || cloned.length === 0) {
    return cloned;
  }

  const summary = calculateSettlementSummary(cloned);
  const diffScaled = Math.round(summary.diff * SCORE_SCALE);
  if (diffScaled === 0) {
    return cloned;
  }

  // 目标：给每位参与分摊的玩家施加 deltaScaled，使得 Σ(deltaScaled) = -diffScaled
  const targetDeltaScaled = -diffScaled;

  if (mode === 'profit_ratio') {
    const profitableIndices: number[] = [];
    let totalProfitScaled = 0;

    cloned.forEach((p, idx) => {
      const netScaled = Math.round(((p.cashOut ?? 0) - p.totalBuyIn) * SCORE_SCALE);
      if (netScaled > 0) {
        profitableIndices.push(idx);
        totalProfitScaled += netScaled;
      }
    });

    if (profitableIndices.length > 0 && totalProfitScaled > 0) {
      // 最大余数法按盈利占比精确分配整数 scaled 单位
      const items = profitableIndices.map((idx) => {
        const netScaled = Math.round(
          ((cloned[idx].cashOut ?? 0) - cloned[idx].totalBuyIn) * SCORE_SCALE
        );
        const exact = (targetDeltaScaled * netScaled) / totalProfitScaled;
        const base = Math.trunc(exact);
        return {
          idx,
          base,
          remainder: Math.abs(exact - base),
          netScaled,
        };
      });

      let allocated = items.reduce((sum, item) => sum + item.base, 0);
      let left = targetDeltaScaled - allocated;
      const step = left > 0 ? 1 : -1;

      items.sort((a, b) => b.remainder - a.remainder || b.netScaled - a.netScaled);
      let cursor = 0;
      while (left !== 0) {
        items[cursor % items.length].base += step;
        left -= step;
        cursor += 1;
      }

      for (const item of items) {
        const current = cloned[item.idx].cashOut ?? 0;
        cloned[item.idx].cashOut = roundScore(current + item.base / SCORE_SCALE);
        cloned[item.idx].isCashedOut = true;
      }
      return cloned;
    }
    // 若无人净盈利，回退到全员均摊
  }

  // 全员均摊模式
  const count = cloned.length;
  const baseShare = Math.trunc(targetDeltaScaled / count);
  let remainder = targetDeltaScaled - baseShare * count;
  const step = remainder > 0 ? 1 : -1;

  // 余数按当前净胜分从高到低分配，保证公平且确定性
  const order = cloned
    .map((p, idx) => ({
      idx,
      netScaled: Math.round(((p.cashOut ?? 0) - p.totalBuyIn) * SCORE_SCALE),
    }))
    .sort((a, b) => b.netScaled - a.netScaled);

  const deltas = new Array<number>(count).fill(baseShare);
  let cursor = 0;
  while (remainder !== 0) {
    deltas[order[cursor % count].idx] += step;
    remainder -= step;
    cursor += 1;
  }

  cloned.forEach((p, idx) => {
    const current = p.cashOut ?? 0;
    p.cashOut = roundScore(current + deltas[idx] / SCORE_SCALE);
    p.isCashedOut = true;
  });

  return cloned;
}

/**
 * 最优积分划转算法：
 * 阶段 1：等额直消剪枝（1 笔消除 2 位玩家）
 * 阶段 2：最大额贪心匹配（严格保证总笔数 <= N - 1）
 */
export function calculateOptimalTransfers(players: Player[]): SettlementTransfer[] {
  const creditors: BalanceNode[] = [];
  const debtors: BalanceNode[] = [];

  for (const p of players) {
    const netScaled = Math.round(((p.cashOut ?? 0) - p.totalBuyIn) * SCORE_SCALE);
    if (netScaled > 0) {
      creditors.push({
        playerId: p.id,
        playerName: p.name,
        scaledAmount: netScaled,
      });
    } else if (netScaled < 0) {
      debtors.push({
        playerId: p.id,
        playerName: p.name,
        scaledAmount: -netScaled,
      });
    }
  }

  const transfers: SettlementTransfer[] = [];

  // 阶段 1：等额直消剪枝
  for (let i = debtors.length - 1; i >= 0; i -= 1) {
    const matchIdx = creditors.findIndex(
      (c) => c.scaledAmount === debtors[i].scaledAmount
    );
    if (matchIdx !== -1) {
      const d = debtors.splice(i, 1)[0];
      const c = creditors.splice(matchIdx, 1)[0];
      transfers.push({
        fromPlayerId: d.playerId,
        fromPlayerName: d.playerName,
        toPlayerId: c.playerId,
        toPlayerName: c.playerName,
        amount: d.scaledAmount / SCORE_SCALE,
      });
    }
  }

  // 阶段 2：最大额贪心匹配
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) => b.scaledAmount - a.scaledAmount);
    creditors.sort((a, b) => b.scaledAmount - a.scaledAmount);

    const d = debtors[0];
    const c = creditors[0];
    const pay = Math.min(d.scaledAmount, c.scaledAmount);

    transfers.push({
      fromPlayerId: d.playerId,
      fromPlayerName: d.playerName,
      toPlayerId: c.playerId,
      toPlayerName: c.playerName,
      amount: pay / SCORE_SCALE,
    });

    d.scaledAmount -= pay;
    c.scaledAmount -= pay;

    if (d.scaledAmount === 0) debtors.shift();
    if (c.scaledAmount === 0) creditors.shift();
  }

  return transfers;
}

/**
 * 生成适合一键复制到微信群的纯文本战报（严格遵循合规中性词汇）
 */
export function generateTextReport(
  session: Session,
  transfers: SettlementTransfer[]
): string {
  const summary = calculateSettlementSummary(session.players);
  const rankedPlayers = [...session.players].sort((a, b) => {
    const netA = (a.cashOut ?? 0) - a.totalBuyIn;
    const netB = (b.cashOut ?? 0) - b.totalBuyIn;
    return netB - netA;
  });

  const lines: string[] = [];
  lines.push(`【${session.title} · 积分战报】`);
  lines.push(
    `盲注：${session.blindLevel} | 单手：${formatScore(session.baseBuyIn)} 分`
  );
  lines.push(`时间：${formatDateTime(session.settledAt ?? Date.now())}`);
  lines.push(`总带入：${formatScore(summary.totalBuyIn)} 分（${rankedPlayers.length} 人）`);
  lines.push('------------------------------');
  lines.push('战绩排名：');

  rankedPlayers.forEach((p, index) => {
    const cashOut = p.cashOut ?? 0;
    const net = roundScore(cashOut - p.totalBuyIn);
    const hands = formatHands(p.totalBuyIn, session.baseBuyIn);
    lines.push(
      `${index + 1}. ${p.name}：${formatSignedScore(net)} 分（带入 ${formatScore(p.totalBuyIn)}/${hands}手，结账 ${formatScore(cashOut)}）`
    );
  });

  lines.push('------------------------------');
  lines.push('最优积分划转方案：');
  if (transfers.length === 0) {
    lines.push('全员收支平衡，无需划转。');
  } else {
    transfers.forEach((t, index) => {
      lines.push(
        `${index + 1}. ${t.fromPlayerName} → ${t.toPlayerName}：${formatScore(t.amount)} 分`
      );
    });
  }

  lines.push('------------------------------');
  lines.push('由「德州扑克桌面计分器」生成');
  return lines.join('\n');
}
