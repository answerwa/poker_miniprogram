import type { PlayerCareerStats, Session } from '../types/index';
import { roundScore } from './format';

/**
 * 基于所有已结算历史对局，按玩家昵称汇总总胜率、总净胜分与盈亏趋势
 */
export function computeAllPlayerStats(
  historySessions: Session[]
): PlayerCareerStats[] {
  // 按结算时间升序排列，以便正确计算累计趋势曲线
  const chronological = [...historySessions]
    .filter((s) => s.status === 'settled')
    .sort((a, b) => (a.settledAt ?? a.createdAt) - (b.settledAt ?? b.createdAt));

  const map = new Map<string, PlayerCareerStats>();

  for (const session of chronological) {
    const sessionDate = session.settledAt ?? session.createdAt;
    for (const player of session.players) {
      const name = player.name.trim();
      if (!name) continue;

      const netScore = roundScore((player.cashOut ?? 0) - player.totalBuyIn);
      let entry = map.get(name);
      if (!entry) {
        entry = {
          name,
          sessionsPlayed: 0,
          sessionsWon: 0,
          winRate: 0,
          totalNetScore: 0,
          totalBuyIn: 0,
          bestSessionNet: Number.NEGATIVE_INFINITY,
          trend: [],
        };
        map.set(name, entry);
      }

      entry.sessionsPlayed += 1;
      if (netScore > 0) {
        entry.sessionsWon += 1;
      }
      entry.totalNetScore = roundScore(entry.totalNetScore + netScore);
      entry.totalBuyIn = roundScore(entry.totalBuyIn + player.totalBuyIn);
      if (netScore > entry.bestSessionNet) {
        entry.bestSessionNet = netScore;
      }
      entry.trend.push({
        sessionId: session.id,
        title: session.title,
        date: sessionDate,
        netScore,
        cumulativeNet: entry.totalNetScore,
      });
    }
  }

  const list = Array.from(map.values()).map((item) => ({
    ...item,
    bestSessionNet:
      item.bestSessionNet === Number.NEGATIVE_INFINITY ? 0 : item.bestSessionNet,
    winRate:
      item.sessionsPlayed > 0
        ? Math.round((item.sessionsWon / item.sessionsPlayed) * 1000) / 10
        : 0,
  }));

  return list.sort(
    (a, b) =>
      b.totalNetScore - a.totalNetScore ||
      b.winRate - a.winRate ||
      b.sessionsPlayed - a.sessionsPlayed
  );
}
