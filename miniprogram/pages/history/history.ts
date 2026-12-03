import { PlayerCareerStats, Session } from '../../types/index';
import {
  formatDateTime,
  formatScore,
  formatShortDate,
  formatSignedScore,
  roundScore,
} from '../../utils/format';
import { enableShareMenu } from '../../utils/share';
import { computeAllPlayerStats } from '../../utils/stats';
import { getHistorySessions } from '../../utils/storage';

interface DisplaySessionItem {
  id: string;
  title: string;
  dateText: string;
  blindLevel: string;
  playerCount: number;
  totalBuyInText: string;
  mvpName: string;
  mvpNetText: string;
}

interface DisplayPlayerStat {
  rank: number;
  name: string;
  sessionsPlayed: number;
  sessionsWon: number;
  winRateText: string;
  totalNetScore: number;
  totalNetText: string;
  netClass: string;
  bestSessionText: string;
  /** 归一化柱状图宽度百分比（用于横向对比） */
  barWidthPercent: number;
  recentTrend: Array<{
    dateText: string;
    netText: string;
    isPositive: boolean;
  }>;
}

Page({
  data: {
    activeTab: 'sessions' as 'sessions' | 'ranking',
    sessions: [] as DisplaySessionItem[],
    ranking: [] as DisplayPlayerStat[],
    totalSessionsCount: 0,
  },

  onLoad() {
    enableShareMenu();
  },

  onShow() {
    this.loadHistory();
  },

  loadHistory() {
    const rawSessions: Session[] = getHistorySessions();
    const sessions: DisplaySessionItem[] = rawSessions.map((s) => {
      const totalBuyIn = s.players.reduce((sum, p) => sum + p.totalBuyIn, 0);
      let mvpName = '-';
      let mvpNet = Number.NEGATIVE_INFINITY;

      for (const p of s.players) {
        const net = roundScore((p.cashOut ?? 0) - p.totalBuyIn);
        if (net > mvpNet) {
          mvpNet = net;
          mvpName = p.name;
        }
      }

      return {
        id: s.id,
        title: s.title,
        dateText: formatDateTime(s.settledAt ?? s.createdAt),
        blindLevel: s.blindLevel,
        playerCount: s.players.length,
        totalBuyInText: formatScore(totalBuyIn),
        mvpName,
        mvpNetText:
          mvpNet === Number.NEGATIVE_INFINITY ? '0' : formatSignedScore(mvpNet),
      };
    });

    const stats: PlayerCareerStats[] = computeAllPlayerStats(rawSessions);
    const maxAbsNet = stats.reduce(
      (max, item) => Math.max(max, Math.abs(item.totalNetScore)),
      1
    );

    const ranking: DisplayPlayerStat[] = stats.map((st, idx) => ({
      rank: idx + 1,
      name: st.name,
      sessionsPlayed: st.sessionsPlayed,
      sessionsWon: st.sessionsWon,
      winRateText: `${st.winRate}%`,
      totalNetScore: st.totalNetScore,
      totalNetText: formatSignedScore(st.totalNetScore),
      netClass:
        st.totalNetScore > 0
          ? 'text-positive'
          : st.totalNetScore < 0
          ? 'text-negative'
          : 'text-secondary',
      bestSessionText: formatSignedScore(st.bestSessionNet),
      barWidthPercent: Math.max(
        8,
        Math.round((Math.abs(st.totalNetScore) / maxAbsNet) * 100)
      ),
      recentTrend: st.trend.slice(-6).map((pt) => ({
        dateText: formatShortDate(pt.date),
        netText: formatSignedScore(pt.netScore),
        isPositive: pt.netScore >= 0,
      })),
    }));

    this.setData({
      sessions,
      ranking,
      totalSessionsCount: rawSessions.length,
    });
  },

  onSwitchTab(e: WechatMiniprogram.CustomEvent) {
    const tab = e.currentTarget.dataset.tab as 'sessions' | 'ranking';
    this.setData({ activeTab: tab });
  },

  onOpenDetail(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id);
    wx.navigateTo({ url: `/pages/history-detail/history-detail?id=${id}` });
  },

  /** 转发给朋友：历史数据仅存在本机，卡片落到首页避免误导 */
  onShareAppMessage() {
    return {
      title: this.getShareTitle(),
      path: '/pages/home/home',
    };
  },

  /** 分享到朋友圈：朋友圈卡片只能带 query，打开时仍是历史页 */
  onShareTimeline() {
    return {
      title: this.getShareTitle(),
    };
  },

  getShareTitle() {
    const count = this.data.totalSessionsCount;
    return count > 0
      ? `好友桌游计分 · 已记录 ${count} 场对局，查战绩看排行`
      : '好友桌游计分 · 纯本地快捷记分，约局记分一秒上手';
  },
});
