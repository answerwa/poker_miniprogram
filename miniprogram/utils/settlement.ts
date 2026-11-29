import type {
  DiffAdjustMode,
  Player,
  Session,
  SettlementSummary,
  SettlementTransfer,
  VenueSplitConfig,
  VenueSplitMode,
  VenueSplitShare,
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
 * 计算公用积分分摊明细：
 * - profitThreshold <= 0：所有净胜 > 0 的正分玩家参与
 * - profitThreshold > 0：仅净胜 >= profitThreshold 的玩家参与
 * - 支持按人数均摊（equal）或按净胜比例分摊（profit_ratio），保证分摊总和严格等于 totalAmount
 */
export function calculateVenueSplitShares(
  players: Player[],
  totalAmount: number,
  profitThreshold: number,
  splitMode: VenueSplitMode
): VenueSplitShare[] {
  const totalScaled = Math.round(totalAmount * SCORE_SCALE);
  if (totalScaled <= 0 || players.length === 0) {
    return [];
  }

  const thresholdScaled = Math.round(Math.max(0, profitThreshold) * SCORE_SCALE);

  const eligible = players
    .map((p) => ({
      player: p,
      netScaled: Math.round(((p.cashOut ?? 0) - p.totalBuyIn) * SCORE_SCALE),
    }))
    .filter((item) =>
      thresholdScaled > 0
        ? item.netScaled >= thresholdScaled
        : item.netScaled > 0
    )
    .sort((a, b) => b.netScaled - a.netScaled);

  if (eligible.length === 0) {
    return [];
  }

  if (splitMode === 'profit_ratio') {
    const totalProfitScaled = eligible.reduce((sum, item) => sum + item.netScaled, 0);
    const items = eligible.map((item) => {
      const exact = (totalScaled * item.netScaled) / totalProfitScaled;
      const base = Math.trunc(exact);
      return {
        player: item.player,
        netScaled: item.netScaled,
        base,
        remainder: exact - base,
      };
    });

    let left = totalScaled - items.reduce((sum, it) => sum + it.base, 0);
    items.sort((a, b) => b.remainder - a.remainder || b.netScaled - a.netScaled);
    let cursor = 0;
    while (left > 0) {
      items[cursor % items.length].base += 1;
      left -= 1;
      cursor += 1;
    }

    return items
      .sort((a, b) => b.netScaled - a.netScaled)
      .map((it) => ({
        playerId: it.player.id,
        playerName: it.player.name,
        amount: it.base / SCORE_SCALE,
      }));
  }

  // 均摊模式
  const count = eligible.length;
  const baseShare = Math.trunc(totalScaled / count);
  let remainder = totalScaled - baseShare * count;

  return eligible.map((item) => {
    let shareScaled = baseShare;
    if (remainder > 0) {
      shareScaled += 1;
      remainder -= 1;
    }
    return {
      playerId: item.player.id,
      playerName: item.player.name,
      amount: shareScaled / SCORE_SCALE,
    };
  });
}

/**
 * 最优积分划转算法：
 * 阶段 1：等额直消剪枝（1 笔消除 2 位玩家）
 * 阶段 2：最大额贪心匹配（严格保证总笔数 <= N - 1）
 * 若启用了公用积分分摊，将自动扣除参与者的分摊积分并计入指定归属人或「公用积分池」
 */
export function calculateOptimalTransfers(
  players: Player[],
  venueSplit?: VenueSplitConfig
): SettlementTransfer[] {
  const creditors: BalanceNode[] = [];
  const debtors: BalanceNode[] = [];

  const shareMap = new Map<string, number>();
  let totalVenueScaled = 0;
  if (venueSplit && venueSplit.enabled && venueSplit.shares.length > 0) {
    for (const sh of venueSplit.shares) {
      const scaled = Math.round(sh.amount * SCORE_SCALE);
      shareMap.set(sh.playerId, (shareMap.get(sh.playerId) ?? 0) + scaled);
      totalVenueScaled += scaled;
    }
  }

  let payerMatched = false;
  for (const p of players) {
    let netScaled = Math.round(((p.cashOut ?? 0) - p.totalBuyIn) * SCORE_SCALE);
    const deduct = shareMap.get(p.id) ?? 0;
    netScaled -= deduct;

    if (
      totalVenueScaled > 0 &&
      venueSplit?.payerPlayerId &&
      venueSplit.payerPlayerId === p.id
    ) {
      netScaled += totalVenueScaled;
      payerMatched = true;
    }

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

  // 未指定在桌归属玩家时，作为「公用积分池」应收节点参与最优划转
  if (totalVenueScaled > 0 && !payerMatched) {
    creditors.push({
      playerId: '__venue__',
      playerName: venueSplit?.payerName?.trim() || '公用积分池',
      scaledAmount: totalVenueScaled,
    });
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

  const shareLookup = new Map<string, number>();
  const activeVenueSplit =
    session.venueSplit &&
    session.venueSplit.enabled &&
    session.venueSplit.shares.length > 0
      ? session.venueSplit
      : null;

  if (activeVenueSplit) {
    for (const sh of activeVenueSplit.shares) {
      shareLookup.set(sh.playerId, sh.amount);
    }
  }

  rankedPlayers.forEach((p, index) => {
    const cashOut = p.cashOut ?? 0;
    const net = roundScore(cashOut - p.totalBuyIn);
    const hands = formatHands(p.totalBuyIn, session.baseBuyIn);
    const shareAmt = shareLookup.get(p.id) ?? 0;
    const shareSuffix = shareAmt > 0 ? `，分摊 -${formatScore(shareAmt)}` : '';
    lines.push(
      `${index + 1}. ${p.name}：${formatSignedScore(net)} 分（带入 ${formatScore(p.totalBuyIn)}/${hands}手，结账 ${formatScore(cashOut)}${shareSuffix}）`
    );
  });

  if (activeVenueSplit) {
    lines.push('------------------------------');
    const ruleText =
      activeVenueSplit.profitThreshold > 0
        ? `净胜 ≥ ${formatScore(activeVenueSplit.profitThreshold)} 分`
        : '正分玩家';
    const modeText = activeVenueSplit.splitMode === 'equal' ? '均摊' : '按净胜比例';
    const payerText = activeVenueSplit.payerName
      ? `，归属人：${activeVenueSplit.payerName}`
      : '，归属：公用积分池';
    lines.push(
      `公用积分分摊：共 ${formatScore(activeVenueSplit.totalAmount)} 分（${ruleText}${modeText}${payerText}）`
    );
    const shareParts = activeVenueSplit.shares.map(
      (sh) => `${sh.playerName} -${formatScore(sh.amount)}`
    );
    lines.push(`分摊明细：${shareParts.join('，')}`);
  }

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
