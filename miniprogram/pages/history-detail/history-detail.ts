import { Session, SettlementTransfer } from '../../types/index';
import {
  formatDateTime,
  formatHands,
  formatScore,
  formatSignedScore,
  roundScore,
} from '../../utils/format';
import {
  calculateOptimalTransfers,
  generateTextReport,
} from '../../utils/settlement';
import {
  enableShareMenu,
  getShareQuery,
  redirectSnapshotQuery,
} from '../../utils/share';
import { buildShareCardPayload } from '../../utils/snapshot';
import {
  deleteHistorySession,
  getHistorySessionById,
} from '../../utils/storage';

interface DetailPlayerRow {
  rank: number;
  name: string;
  buyInText: string;
  handsText: string;
  cashOutText: string;
  netText: string;
  netClass: string;
}

Page({
  data: {
    session: null as Session | null,
    fromSettle: false,
    dateText: '',
    totalBuyInText: '0',
    players: [] as DetailPlayerRow[],
    transfers: [] as Array<{
      fromPlayerName: string;
      toPlayerName: string;
      amountText: string;
    }>,
    venueSplitSummary: '',
    venueShares: [] as Array<{ playerName: string; amountText: string }>,
    reportText: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    enableShareMenu();
    // 朋友圈卡片只能带 query，打开时仍是详情页；有快照参数则转交快照页
    if (redirectSnapshotQuery(query)) return;

    const id = query.id;
    const fromSettle = query.fromSettle === '1';
    if (!id) {
      wx.redirectTo({ url: '/pages/home/home' });
      return;
    }

    const session = getHistorySessionById(id);
    if (!session) {
      wx.showToast({ title: '未找到该场战绩记录', icon: 'none' });
      setTimeout(() => wx.reLaunch({ url: '/pages/home/home' }), 800);
      return;
    }

    wx.setNavigationBarTitle({ title: session.title });

    const totalBuyIn = session.players.reduce((sum, p) => sum + p.totalBuyIn, 0);
    const ranked = [...session.players].sort((a, b) => {
      const netA = (a.cashOut ?? 0) - a.totalBuyIn;
      const netB = (b.cashOut ?? 0) - b.totalBuyIn;
      return netB - netA;
    });

    const players: DetailPlayerRow[] = ranked.map((p, idx) => {
      const cashOut = p.cashOut ?? 0;
      const net = roundScore(cashOut - p.totalBuyIn);
      return {
        rank: idx + 1,
        name: p.name,
        buyInText: formatScore(p.totalBuyIn),
        handsText: formatHands(p.totalBuyIn, session.baseBuyIn),
        cashOutText: formatScore(cashOut),
        netText: formatSignedScore(net),
        netClass:
          net > 0 ? 'text-positive' : net < 0 ? 'text-negative' : 'text-secondary',
      };
    });

    const rawTransfers: SettlementTransfer[] =
      session.transfers ??
      calculateOptimalTransfers(session.players, session.venueSplit);
    const reportText = generateTextReport(session, rawTransfers);

    let venueSplitSummary = '';
    let venueShares: Array<{ playerName: string; amountText: string }> = [];
    if (
      session.venueSplit &&
      session.venueSplit.enabled &&
      session.venueSplit.shares.length > 0
    ) {
      const vs = session.venueSplit;
      const rule =
        vs.profitThreshold > 0
          ? `净胜 ≥ ${formatScore(vs.profitThreshold)} 分`
          : '正分玩家';
      const mode = vs.splitMode === 'equal' ? '均摊' : '按净胜比例';
      const payer = vs.payerName ? ` · 归属人：${vs.payerName}` : ' · 归属：公用积分池';
      venueSplitSummary = `总计 ${formatScore(vs.totalAmount)} 分（${rule}${mode}${payer}）`;
      venueShares = vs.shares.map((sh) => ({
        playerName: sh.playerName,
        amountText: formatScore(sh.amount),
      }));
    }

    this.setData({
      session,
      fromSettle,
      dateText: formatDateTime(session.settledAt ?? session.createdAt),
      totalBuyInText: formatScore(totalBuyIn),
      players,
      transfers: rawTransfers.map((t) => ({
        fromPlayerName: t.fromPlayerName,
        toPlayerName: t.toPlayerName,
        amountText: formatScore(t.amount),
      })),
      venueSplitSummary,
      venueShares,
      reportText,
    });
  },

  onCopyReport() {
    if (!this.data.reportText) return;
    wx.setClipboardData({
      data: this.data.reportText,
      success: () => {
        wx.showToast({ title: '战报已复制', icon: 'success' });
      },
    });
  },

  onGoHome() {
    wx.reLaunch({ url: '/pages/home/home' });
  },

  onDeleteRecord() {
    const session = this.data.session;
    if (!session) return;

    wx.showModal({
      title: '删除历史战绩',
      content: `确认删除「${session.title}」的战绩记录吗？删除后将同时从总榜统计中移除。`,
      confirmText: '确认删除',
      confirmColor: '#f26c6c',
      success: (res) => {
        if (res.confirm) {
          deleteHistorySession(session.id);
          wx.showToast({ title: '已删除', icon: 'none' });
          setTimeout(() => {
            if (this.data.fromSettle) {
              wx.reLaunch({ url: '/pages/home/home' });
            } else {
              wx.navigateBack();
            }
          }, 400);
        }
      },
    });
  },

  /** 构造单场战报的分享内容 */
  getSharePayload() {
    const session = this.data.session;
    if (!session) {
      return {
        title: '好友桌游计分 · 纯本地快捷记分',
        path: '/pages/home/home',
      };
    }
    return buildShareCardPayload(session);
  },

  /** 转发历史单场战报卡片到微信群 */
  onShareAppMessage() {
    return this.getSharePayload();
  },

  /** 分享到朋友圈：快照参数放进 query，打开时由 onLoad 转到快照页 */
  onShareTimeline() {
    const payload = this.getSharePayload();
    return {
      title: payload.title,
      query: getShareQuery(payload.path),
    };
  },
});
