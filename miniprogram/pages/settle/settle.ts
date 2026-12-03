import {
  DiffAdjustMode,
  Player,
  Session,
  SettlementTransfer,
  VenueSplitConfig,
  VenueSplitMode,
} from '../../types/index';
import { formatHands, formatScore, formatSignedScore, roundScore } from '../../utils/format';
import {
  applyDiffAdjustment,
  calculateOptimalTransfers,
  calculateSettlementSummary,
  calculateVenueSplitShares,
  generateTextReport,
} from '../../utils/settlement';
import {
  enableShareMenu,
  getShareQuery,
  redirectSnapshotQuery,
} from '../../utils/share';
import { buildShareCardPayload } from '../../utils/snapshot';
import { getActiveSession, settleActiveSession } from '../../utils/storage';

interface SettlePlayerRow {
  id: string;
  name: string;
  totalBuyIn: number;
  totalBuyInText: string;
  handsText: string;
  cashOutInput: string;
  cashOut: number | null;
  isEarlyCashedOut: boolean;
  netText: string;
  netClass: string;
}

interface DisplayTransfer {
  fromPlayerName: string;
  toPlayerName: string;
  amountText: string;
}

Page({
  data: {
    session: null as Session | null,
    rows: [] as SettlePlayerRow[],
    /** 记录自动平账前的原始录入值，便于一键还原 */
    rawCashOutBackup: null as Record<string, string> | null,
    appliedAdjustMode: 'manual' as DiffAdjustMode,
    originalDiffBeforeAdjust: 0,

    totalBuyInText: '0',
    totalCashOutText: '0',
    diffValue: 0,
    diffLabel: '已平账',
    diffStatusClass: 'diff-ok',
    allCashedOut: false,
    isBalanced: false,

    // 公用积分分摊（独立于差账平账）
    venueEnabled: false,
    venueAmountInput: '',
    venueThresholdInput: '0',
    venueThresholdPresets: [
      { label: '净胜>0', value: '0' },
      { label: '≥300', value: '300' },
      { label: '≥500', value: '500' },
      { label: '≥1000', value: '1000' },
    ],
    venueSplitMode: 'equal' as VenueSplitMode,
    venuePayerId: '',
    venuePayerName: '',
    venueSplitConfig: undefined as VenueSplitConfig | undefined,
    displayVenueShares: [] as Array<{ playerName: string; amountText: string }>,
    venueWarning: '',

    transfers: [] as SettlementTransfer[],
    displayTransfers: [] as DisplayTransfer[],
    reportText: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    enableShareMenu();
    // 朋友圈卡片只能带 query，打开时仍是结算页；有快照参数则转交快照页
    if (redirectSnapshotQuery(query)) return;

    const session = getActiveSession();
    if (!session) {
      wx.redirectTo({ url: '/pages/home/home' });
      return;
    }

    const rows: SettlePlayerRow[] = session.players.map((p) => {
      const cashOutInput =
        p.cashOut !== null && p.cashOut !== undefined ? formatScore(p.cashOut) : '';
      return this.buildRow(p, session.baseBuyIn, cashOutInput, p.isCashedOut);
    });

    this.setData({ session, rows }, () => {
      this.recalculate();
    });
  },

  buildRow(
    player: Player,
    baseBuyIn: number,
    cashOutInput: string,
    isEarlyCashedOut: boolean
  ): SettlePlayerRow {
    const trimmed = cashOutInput.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    const validCashOut =
      parsed !== null && !Number.isNaN(parsed) && Number.isFinite(parsed)
        ? roundScore(parsed)
        : null;
    const net = validCashOut !== null ? roundScore(validCashOut - player.totalBuyIn) : 0;

    return {
      id: player.id,
      name: player.name,
      totalBuyIn: player.totalBuyIn,
      totalBuyInText: formatScore(player.totalBuyIn),
      handsText: formatHands(player.totalBuyIn, baseBuyIn),
      cashOutInput,
      cashOut: validCashOut,
      isEarlyCashedOut,
      netText: validCashOut !== null ? formatSignedScore(net) : '--',
      netClass:
        validCashOut === null
          ? 'text-muted'
          : net > 0
          ? 'text-positive'
          : net < 0
          ? 'text-negative'
          : 'text-secondary',
    };
  },

  toPlayers(rows: SettlePlayerRow[]): Player[] {
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      totalBuyIn: r.totalBuyIn,
      cashOut: r.cashOut,
      isCashedOut: r.cashOut !== null,
    }));
  },

  onCashOutInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const id = String(e.currentTarget.dataset.id);
    const val = e.detail.value;
    const session = this.data.session;
    if (!session) return;

    const nextRows = this.data.rows.map((r) => {
      if (r.id !== id) return r;
      const origPlayer = session.players.find((p) => p.id === id)!;
      return this.buildRow(origPlayer, session.baseBuyIn, val, r.isEarlyCashedOut);
    });

    this.setData(
      {
        rows: nextRows,
        rawCashOutBackup: null,
        appliedAdjustMode: 'manual',
        originalDiffBeforeAdjust: 0,
      },
      () => this.recalculate()
    );
  },

  /** 快捷将未填写玩家清零（适用于剩余 0 分玩家较多时） */
  onFillEmptyZero() {
    const session = this.data.session;
    if (!session) return;
    const nextRows = this.data.rows.map((r) => {
      if (r.cashOutInput.trim() !== '') return r;
      const origPlayer = session.players.find((p) => p.id === r.id)!;
      return this.buildRow(origPlayer, session.baseBuyIn, '0', r.isEarlyCashedOut);
    });
    this.setData({ rows: nextRows }, () => this.recalculate());
  },

  recalculate() {
    const session = this.data.session;
    if (!session) return;

    const players = this.toPlayers(this.data.rows);
    const summary = calculateSettlementSummary(players);

    let diffLabel = '已平账';
    let diffStatusClass = 'diff-ok';
    if (!summary.allCashedOut) {
      diffLabel = '待录完所有玩家';
      diffStatusClass = 'diff-pending';
    } else if (summary.diff > 0) {
      diffLabel = `多水 +${formatScore(summary.diff)}`;
      diffStatusClass = 'diff-warn';
    } else if (summary.diff < 0) {
      diffLabel = `少水 ${formatScore(summary.diff)}`;
      diffStatusClass = 'diff-error';
    }

    let transfers: SettlementTransfer[] = [];
    let reportText = '';
    let venueSplitConfig: VenueSplitConfig | undefined;
    let displayVenueShares: Array<{ playerName: string; amountText: string }> = [];
    let venueWarning = '';

    if (summary.allCashedOut && summary.isBalanced) {
      if (this.data.venueEnabled) {
        const amtNum = Number(this.data.venueAmountInput.trim());
        const thNum = Number(this.data.venueThresholdInput.trim() || '0');
        const validAmount =
          !Number.isNaN(amtNum) && Number.isFinite(amtNum) && amtNum > 0
            ? roundScore(amtNum)
            : 0;
        const validThreshold =
          !Number.isNaN(thNum) && Number.isFinite(thNum) && thNum > 0
            ? roundScore(thNum)
            : 0;

        if (validAmount > 0) {
          const shares = calculateVenueSplitShares(
            players,
            validAmount,
            validThreshold,
            this.data.venueSplitMode
          );
          if (shares.length === 0) {
            venueWarning =
              validThreshold > 0
                ? `当前无人净胜达到 ≥ ${formatScore(validThreshold)} 分，暂未分摊（可调低门槛）`
                : '当前无正分玩家，暂未分摊';
          } else {
            venueSplitConfig = {
              enabled: true,
              totalAmount: validAmount,
              profitThreshold: validThreshold,
              splitMode: this.data.venueSplitMode,
              payerPlayerId: this.data.venuePayerId || undefined,
              payerName: this.data.venuePayerName || undefined,
              shares,
            };
            displayVenueShares = shares.map((sh) => ({
              playerName: sh.playerName,
              amountText: formatScore(sh.amount),
            }));
          }
        }
      }

      transfers = calculateOptimalTransfers(players, venueSplitConfig);
      reportText = generateTextReport(
        {
          ...session,
          players,
          settledAt: Date.now(),
          venueSplit: venueSplitConfig,
        },
        transfers
      );
    }

    const displayTransfers: DisplayTransfer[] = transfers.map((t) => ({
      fromPlayerName: t.fromPlayerName,
      toPlayerName: t.toPlayerName,
      amountText: formatScore(t.amount),
    }));

    this.setData({
      totalBuyInText: formatScore(summary.totalBuyIn),
      totalCashOutText: formatScore(summary.totalCashOut),
      diffValue: summary.diff,
      diffLabel,
      diffStatusClass,
      allCashedOut: summary.allCashedOut,
      isBalanced: summary.isBalanced,
      venueSplitConfig,
      displayVenueShares,
      venueWarning,
      transfers,
      displayTransfers,
      reportText,
    });
  },

  /** 一键应用差额平账策略 */
  onApplyAutoBalance(e: WechatMiniprogram.CustomEvent) {
    const mode = e.currentTarget.dataset.mode as DiffAdjustMode;
    const session = this.data.session;
    if (!session || !this.data.allCashedOut) return;

    // 备份原始输入，方便随时还原
    const backup: Record<string, string> = {};
    this.data.rows.forEach((r) => {
      backup[r.id] = r.cashOutInput;
    });

    const originalDiff = this.data.diffValue;
    const currentPlayers = this.toPlayers(this.data.rows);
    const adjustedPlayers = applyDiffAdjustment(currentPlayers, mode);

    const nextRows = adjustedPlayers.map((p) => {
      const oldRow = this.data.rows.find((r) => r.id === p.id)!;
      return this.buildRow(
        p,
        session.baseBuyIn,
        formatScore(p.cashOut ?? 0),
        oldRow.isEarlyCashedOut
      );
    });

    wx.vibrateShort({ type: 'light' });
    this.setData(
      {
        rows: nextRows,
        rawCashOutBackup: this.data.rawCashOutBackup ?? backup,
        appliedAdjustMode: mode,
        originalDiffBeforeAdjust: originalDiff,
      },
      () => {
        this.recalculate();
        wx.showToast({
          title: mode === 'equal' ? '已按全员均摊平账' : '已按盈利比例平账',
          icon: 'none',
        });
      }
    );
  },

  /** 还原自动平账前的原始录入值 */
  onRestoreRaw() {
    const backup = this.data.rawCashOutBackup;
    const session = this.data.session;
    if (!backup || !session) return;

    const nextRows = this.data.rows.map((r) => {
      const origPlayer = session.players.find((p) => p.id === r.id)!;
      return this.buildRow(
        origPlayer,
        session.baseBuyIn,
        backup[r.id] ?? '',
        r.isEarlyCashedOut
      );
    });

    this.setData(
      {
        rows: nextRows,
        rawCashOutBackup: null,
        appliedAdjustMode: 'manual',
        originalDiffBeforeAdjust: 0,
      },
      () => this.recalculate()
    );
  },

  /** 公用积分分摊开关与参数调整 */
  onToggleVenueSplit(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    this.setData({ venueEnabled: Boolean(e.detail.value) }, () =>
      this.recalculate()
    );
  },

  onVenueAmountInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ venueAmountInput: e.detail.value }, () => this.recalculate());
  },

  onVenueThresholdInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ venueThresholdInput: e.detail.value }, () =>
      this.recalculate()
    );
  },

  onSelectThresholdPreset(e: WechatMiniprogram.CustomEvent) {
    const val = String(e.currentTarget.dataset.value ?? '0');
    this.setData({ venueThresholdInput: val }, () => this.recalculate());
  },

  onSelectVenueSplitMode(e: WechatMiniprogram.CustomEvent) {
    const mode = e.currentTarget.dataset.mode as VenueSplitMode;
    this.setData({ venueSplitMode: mode }, () => this.recalculate());
  },

  onSelectVenuePayer(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const name = String(e.currentTarget.dataset.name ?? '');
    this.setData({ venuePayerId: id, venuePayerName: name }, () =>
      this.recalculate()
    );
  },

  /** 一键复制纯文本战报 */
  onCopyReport() {
    if (!this.data.reportText) {
      wx.showToast({ title: '请先完成平账后再复制战报', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: this.data.reportText,
      success: () => {
        wx.showToast({ title: '战报已复制，可发微信群', icon: 'success' });
      },
    });
  },

  /** 确认结算并归档至历史战绩 */
  onConfirmSettle() {
    if (!this.data.allCashedOut) {
      wx.showToast({ title: '还有玩家未录入剩余积分', icon: 'none' });
      return;
    }
    if (!this.data.isBalanced) {
      wx.showToast({ title: '当前尚未平账，请先处理差额', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '确认完成结算',
      content: '确认后本场对局将归档至「历史战绩」，并结束当前桌面计分。',
      confirmText: '确认归档',
      confirmColor: '#2dd48e',
      success: (res) => {
        if (!res.confirm) return;
        const finalPlayers = this.toPlayers(this.data.rows);
        const settled = settleActiveSession(
          finalPlayers,
          this.data.transfers,
          this.data.originalDiffBeforeAdjust,
          this.data.venueSplitConfig
        );
        if (settled) {
          wx.showToast({ title: '已归档至历史战绩', icon: 'success' });
          setTimeout(() => {
            wx.reLaunch({
              url: `/pages/history-detail/history-detail?id=${settled.id}&fromSettle=1`,
            });
          }, 500);
        }
      },
    });
  },

  /** 构造本场结算战报的分享内容 */
  getSharePayload() {
    const session = this.data.session;
    if (!session) {
      return {
        title: '好友桌游计分 · 纯本地快捷记分',
        path: '/pages/home/home',
      };
    }
    const players = this.toPlayers(this.data.rows);
    const snapshotSession: Session = {
      ...session,
      status: this.data.allCashedOut && this.data.isBalanced ? 'settled' : 'active',
      players,
      settledAt: Date.now(),
      venueSplit: this.data.venueSplitConfig,
    };
    return buildShareCardPayload(snapshotSession);
  },

  /** 转发本场结算战报卡片到微信群 */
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
