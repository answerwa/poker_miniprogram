import type { LogType, Session, SettlementTransfer } from '../../types/index';
import {
  formatDateTime,
  formatHands,
  formatScore,
  formatSignedScore,
  formatTime,
  roundScore,
} from '../../utils/format';
import {
  calculateOptimalTransfers,
  generateTextReport,
} from '../../utils/settlement';
import { enableShareMenu } from '../../utils/share';
import {
  DecodedSnapshot,
  decodeSessionSnapshot,
} from '../../utils/snapshot';
import {
  getActiveSession,
  importActiveSessionFromSnapshot,
} from '../../utils/storage';

interface SnapshotPlayerRow {
  rank: number;
  name: string;
  buyInText: string;
  handsText: string;
  isCashedOut: boolean;
  cashOutText: string;
  netText: string;
  netClass: string;
}

interface SnapshotLogRow {
  id: string;
  timeText: string;
  playerName: string;
  actionLabel: string;
  amountText: string;
  isCashOut: boolean;
}

function getLogLabel(type: LogType): string {
  switch (type) {
    case 'buyin':
      return '初始带入';
    case 'rebuy':
      return '追加带入';
    case 'cashout':
      return '提前离桌';
    case 'adjust':
      return '系统平账';
    default:
      return '记录';
  }
}

Page({
  data: {
    invalid: false,
    rawParam: '',
    snapshot: null as DecodedSnapshot | null,
    isSettled: false,
    isHandover: false,
    snapshotTimeText: '',
    totalBuyInText: '0',
    totalHandsText: '0',
    players: [] as SnapshotPlayerRow[],
    transfers: [] as Array<{
      fromPlayerName: string;
      toPlayerName: string;
      amountText: string;
    }>,
    venueSplitSummary: '',
    venueShares: [] as Array<{ playerName: string; amountText: string }>,
    logs: [] as SnapshotLogRow[],
    reportText: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    enableShareMenu();
    const raw = query.d;
    const isHandover = query.handover === '1';
    const decoded = decodeSessionSnapshot(raw);
    if (!decoded) {
      this.setData({ invalid: true });
      return;
    }

    wx.setNavigationBarTitle({ title: decoded.title });

    const isSettled = decoded.status === 'settled';
    const totalBuyIn = decoded.players.reduce((sum, p) => sum + p.totalBuyIn, 0);

    // 已结算按净胜分降序，进行中按累计带入降序
    const sorted = [...decoded.players].sort((a, b) => {
      if (isSettled) {
        const netA = (a.cashOut ?? 0) - a.totalBuyIn;
        const netB = (b.cashOut ?? 0) - b.totalBuyIn;
        return netB - netA;
      }
      return b.totalBuyIn - a.totalBuyIn;
    });

    const players: SnapshotPlayerRow[] = sorted.map((p, idx) => {
      const cashOut = p.cashOut;
      const net = cashOut !== null ? roundScore(cashOut - p.totalBuyIn) : 0;
      return {
        rank: idx + 1,
        name: p.name,
        buyInText: formatScore(p.totalBuyIn),
        handsText: formatHands(p.totalBuyIn, decoded.baseBuyIn),
        isCashedOut: p.isCashedOut,
        cashOutText: cashOut !== null ? formatScore(cashOut) : '-',
        netText: cashOut !== null ? formatSignedScore(net) : '--',
        netClass:
          cashOut === null
            ? 'text-muted'
            : net > 0
            ? 'text-positive'
            : net < 0
            ? 'text-negative'
            : 'text-secondary',
      };
    });

    let transfers: SettlementTransfer[] = [];
    let reportText = '';
    let venueSplitSummary = '';
    let venueShares: Array<{ playerName: string; amountText: string }> = [];

    if (isSettled) {
      transfers = calculateOptimalTransfers(decoded.players, decoded.venueSplit);
      const fakeSession: Session = {
        id: 'snapshot',
        title: decoded.title,
        blindLevel: decoded.blindLevel,
        baseBuyIn: decoded.baseBuyIn,
        status: 'settled',
        players: decoded.players,
        logs: [],
        createdAt: decoded.snapshotAt,
        settledAt: decoded.snapshotAt,
        transfers,
        venueSplit: decoded.venueSplit,
      };
      reportText = generateTextReport(fakeSession, transfers);

      if (
        decoded.venueSplit &&
        decoded.venueSplit.enabled &&
        decoded.venueSplit.shares.length > 0
      ) {
        const vs = decoded.venueSplit;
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
    }

    const logs: SnapshotLogRow[] = [...decoded.recentLogs]
      .reverse()
      .map((lg) => ({
        id: lg.id,
        timeText: formatTime(lg.timestamp),
        playerName: lg.playerName,
        actionLabel: getLogLabel(lg.type),
        amountText: `${lg.type === 'cashout' ? '剩余 ' : '+'}${formatScore(lg.amount)}`,
        isCashOut: lg.type === 'cashout',
      }));

    this.setData({
      rawParam: raw ?? '',
      snapshot: decoded,
      isSettled,
      isHandover: isHandover && !isSettled,
      snapshotTimeText: formatDateTime(decoded.snapshotAt),
      totalBuyInText: formatScore(totalBuyIn),
      totalHandsText: formatHands(totalBuyIn, decoded.baseBuyIn),
      players,
      transfers: transfers.map((t) => ({
        fromPlayerName: t.fromPlayerName,
        toPlayerName: t.toPlayerName,
        amountText: formatScore(t.amount),
      })),
      venueSplitSummary,
      venueShares,
      logs,
      reportText,
    });
  },

  getShareTitle() {
    const snap = this.data.snapshot;
    if (!snap) return '好友桌游计分 · 纯本地快捷记分';
    const suffix = this.data.isSettled ? '点击查看完整战报与划转' : '点击查看当前带入明细';
    return `【${snap.title}】${snap.players.length}人 · 总带入 ${this.data.totalBuyInText} 分，${suffix}`;
  },

  /** 支持群友二次转发该快照卡片 */
  onShareAppMessage() {
    if (!this.data.snapshot) {
      return {
        title: '好友桌游计分 · 纯本地快捷记分',
        path: '/pages/home/home',
      };
    }
    return {
      title: this.getShareTitle(),
      path: `/pages/snapshot/snapshot?d=${encodeURIComponent(this.data.rawParam)}`,
    };
  },

  /** 支持群友从朋友圈二次打开该快照卡片 */
  onShareTimeline() {
    if (!this.data.snapshot) {
      return { title: '好友桌游计分 · 纯本地快捷记分' };
    }
    return {
      title: this.getShareTitle(),
      query: `d=${encodeURIComponent(this.data.rawParam)}`,
    };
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

  onStartOwnSession() {
    wx.reLaunch({ url: '/pages/home/home' });
  },

  /** 接手本场进行中对局并导入到本地桌面继续计分 */
  onTakeOverSession() {
    const snap = this.data.snapshot;
    if (!snap || snap.status === 'settled') return;

    const existing = getActiveSession();
    const content = existing
      ? `你本地正在记分「${existing.title}」。接手「${snap.title}」会作为新对局加入，原对局会保留，确认继续吗？`
      : `确认将「${snap.title}」（${snap.players.length}人，总带入 ${this.data.totalBuyInText} 分）导入到本地并接手继续计分吗？`;

    wx.showModal({
      title: '接手本局继续计分',
      content,
      confirmText: '确认接手',
      confirmColor: '#2dd48e',
      success: (res) => {
        if (!res.confirm) return;
        importActiveSessionFromSnapshot(snap);
        wx.showToast({ title: '已接手，正在进入桌面', icon: 'success' });
        setTimeout(() => {
          wx.reLaunch({ url: '/pages/table/table' });
        }, 450);
      },
    });
  },
});
