import { FrequentPlayer, Log, Player, Session } from '../../types/index';
import { formatHands, formatScore, formatTime, roundScore } from '../../utils/format';
import { buildSeatLayout, getSeatTagText, SeatView } from '../../utils/seat-layout';
import {
  enableShareMenu,
  getShareQuery,
  redirectSnapshotQuery,
} from '../../utils/share';
import { buildShareCardPayload, getUnsyncedShareCount } from '../../utils/snapshot';
import {
  addPlayerToActiveSession,
  canUndoActiveSession,
  getActiveSession,
  getCurrentActiveSessionId,
  getFrequentPlayers,
  markActiveSessionShared,
  randomizeActiveSessionSeats,
  recordPlayerBuyIn,
  recordPlayerCashOut,
  switchActiveSession,
  undoLastAction,
} from '../../utils/storage';

interface DisplayLog {
  id: string;
  timeText: string;
  playerName: string;
  actionLabel: string;
  amountText: string;
  type: string;
  locked: boolean;
}

function getLogActionLabel(type: Log['type']): string {
  switch (type) {
    case 'buyin':
      return '初始带入';
    case 'rebuy':
      return '追加带入';
    case 'cashout':
      return '提前结账';
    case 'adjust':
      return '系统平账';
    default:
      return '记录';
  }
}

Page({
  data: {
    session: null as Session | null,
    /** 当前桌面页绑定的对局 ID，防止返回旧页面时串局 */
    sessionId: '',
    totalBuyInText: '0',
    totalHandsText: '0',
    activeCount: 0,
    cashedOutCount: 0,
    seatedNames: [] as string[],
    frequentPlayers: [] as FrequentPlayer[],
    canUndo: false,
    logCount: 0,
    unsyncedShareCount: 0,
    hasAssignedSeats: false,
    seatList: [] as Array<{ seatNumber: number; name: string }>,
    seatViews: [] as SeatView[],
    isCompactSeats: false,
    displayLogs: [] as DisplayLog[],

    // 弹窗状态
    showPlayerPicker: false,
    showLogsDrawer: false,
    showSeatModal: false,

    // 数值输入弹窗（复用：自定义带入 / 提前结账）
    modalVisible: false,
    modalMode: 'buyin' as 'buyin' | 'cashout',
    modalPlayerId: '',
    modalTitle: '',
    modalSubtitle: '',
    modalPlaceholder: '',
    modalInitialValue: '',
    modalAllowZero: false,
    modalQuickAmounts: [] as number[],
    modalConfirmText: '确认',
  },

  onLoad(query: Record<string, string | undefined>) {
    enableShareMenu();
    // 朋友圈卡片只能带 query，打开时仍是桌面页；有快照参数则转交快照页
    if (redirectSnapshotQuery(query)) return;
    // 从首页指定某一场对局进入时，先把它设为当前局
    if (query.id) switchActiveSession(query.id);
    this.setData({ sessionId: getCurrentActiveSessionId() ?? '' });
  },

  onShow() {
    // 页面栈里可能存在多场对局的桌面页，回到旧页面时切回它绑定的那场
    const expectedId = this.data.sessionId;
    if (expectedId && getCurrentActiveSessionId() !== expectedId) {
      if (!switchActiveSession(expectedId)) {
        wx.redirectTo({ url: '/pages/home/home' });
        return;
      }
    }
    this.syncSession();
  },

  syncSession() {
    const session = getActiveSession();
    if (!session) {
      wx.redirectTo({ url: '/pages/home/home' });
      return;
    }

    wx.setNavigationBarTitle({ title: session.title });

    const totalBuyIn = session.players.reduce((sum, p) => sum + p.totalBuyIn, 0);
    const cashedOutCount = session.players.filter((p) => p.isCashedOut).length;
    const displayLogs: DisplayLog[] = [...session.logs]
      .reverse()
      .map((lg) => ({
        id: lg.id,
        timeText: formatTime(lg.timestamp),
        playerName: lg.playerName,
        actionLabel: getLogActionLabel(lg.type),
        amountText: `${lg.type === 'cashout' ? '剩余 ' : '+'}${formatScore(lg.amount)}`,
        type: lg.type,
        locked: Boolean(lg.locked),
      }));

    const unsyncedShareCount = getUnsyncedShareCount(session);
    const seatList = session.players
      .filter((p) => !p.isCashedOut && typeof p.seatNumber === 'number')
      .sort((a, b) => (a.seatNumber ?? 0) - (b.seatNumber ?? 0))
      .map((p) => ({
        seatNumber: p.seatNumber as number,
        name: p.name,
      }));

    this.setData({
      session,
      totalBuyInText: formatScore(totalBuyIn),
      totalHandsText: formatHands(totalBuyIn, session.baseBuyIn),
      activeCount: session.players.length - cashedOutCount,
      cashedOutCount,
      seatedNames: session.players.map((p) => p.name),
      frequentPlayers: getFrequentPlayers(),
      canUndo: canUndoActiveSession(session),
      logCount: session.logs.length,
      unsyncedShareCount,
      hasAssignedSeats: seatList.length > 0,
      seatList,
      seatViews: buildSeatLayout(seatList),
      isCompactSeats: seatList.length > 8,
      displayLogs,
    });
  },

  /** 快捷 +1手 / +0.5手 */
  onQuickBuyIn(e: WechatMiniprogram.CustomEvent<{ playerId: string; amount: number }>) {
    const { playerId, amount } = e.detail;
    const updated = recordPlayerBuyIn(playerId, amount);
    if (updated) {
      wx.vibrateShort({ type: 'light' });
      this.syncSession();
      const player = updated.players.find((p) => p.id === playerId);
      wx.showToast({
        title: `${player?.name ?? ''} +${formatScore(amount)} 分`,
        icon: 'none',
        duration: 1000,
      });
    }
  },

  /** 打开自定义带入弹窗 */
  onOpenCustomBuyIn(e: WechatMiniprogram.CustomEvent<{ player: Player }>) {
    const { player } = e.detail;
    const base = this.data.session?.baseBuyIn ?? 200;
    this.setData({
      modalVisible: true,
      modalMode: 'buyin',
      modalPlayerId: player.id,
      modalTitle: `${player.name} · 自定义带入`,
      modalSubtitle: `当前累计带入 ${formatScore(player.totalBuyIn)} 分`,
      modalPlaceholder: '请输入本次追加积分',
      modalInitialValue: '',
      modalAllowZero: false,
      modalQuickAmounts: [
        roundScore(base * 0.5),
        base,
        roundScore(base * 1.5),
        roundScore(base * 2),
      ],
      modalConfirmText: '确认追加带入',
    });
  },

  /** 打开提前结账弹窗 */
  onOpenEarlyCashOut(e: WechatMiniprogram.CustomEvent<{ player: Player }>) {
    const { player } = e.detail;
    this.setData({
      modalVisible: true,
      modalMode: 'cashout',
      modalPlayerId: player.id,
      modalTitle: `${player.name} · 提前结账`,
      modalSubtitle: `累计带入 ${formatScore(player.totalBuyIn)} 分，请输入当前剩余积分`,
      modalPlaceholder: '剩余积分（清零可输入 0）',
      modalInitialValue:
        player.cashOut !== null ? formatScore(player.cashOut) : '',
      modalAllowZero: true,
      modalQuickAmounts: [0, player.totalBuyIn],
      modalConfirmText: '确认提前结账',
    });
  },

  onCloseModal() {
    this.setData({ modalVisible: false });
  },

  onConfirmModal(e: WechatMiniprogram.CustomEvent<{ amount: number }>) {
    const { amount } = e.detail;
    const { modalMode, modalPlayerId } = this.data;

    if (modalMode === 'buyin') {
      recordPlayerBuyIn(modalPlayerId, amount);
      wx.vibrateShort({ type: 'light' });
      wx.showToast({ title: `已带入 +${formatScore(amount)} 分`, icon: 'none' });
    } else {
      recordPlayerCashOut(modalPlayerId, amount);
      wx.vibrateShort({ type: 'light' });
      wx.showToast({ title: `已记录结账 ${formatScore(amount)} 分`, icon: 'none' });
    }

    this.setData({ modalVisible: false });
    this.syncSession();
  },

  /** 撤销最近一条流水记录 */
  onUndo() {
    if (!this.data.canUndo) {
      wx.showToast({ title: '暂无可撤销的记录', icon: 'none' });
      return;
    }

    const latest = this.data.displayLogs[0];
    wx.showModal({
      title: '撤销最近一条记录',
      content: `确认撤销「${latest.playerName} ${latest.actionLabel} ${latest.amountText}」吗？`,
      confirmText: '确认撤销',
      confirmColor: '#f0b94b',
      success: (res) => {
        if (res.confirm) {
          const { undoneLog } = undoLastAction();
          if (undoneLog) {
            wx.vibrateShort({ type: 'medium' });
            this.syncSession();
            wx.showToast({ title: '已撤销上一步操作', icon: 'none' });
          }
        }
      },
    });
  },

  /** 添加玩家弹窗 */
  onOpenPlayerPicker() {
    this.setData({ showPlayerPicker: true });
  },

  onClosePlayerPicker() {
    this.setData({ showPlayerPicker: false });
  },

  onAddPlayer(e: WechatMiniprogram.CustomEvent<{ name: string; initialBuyIn: number }>) {
    const { name, initialBuyIn } = e.detail;
    const { error, assignedSeatMessage } = addPlayerToActiveSession(name, initialBuyIn);
    if (error) {
      wx.showToast({ title: error, icon: 'none' });
      return;
    }
    wx.vibrateShort({ type: 'light' });
    this.syncSession();
    if (assignedSeatMessage) {
      this.setData({ showPlayerPicker: false });
      wx.showModal({
        title: '随机分座完成',
        content: assignedSeatMessage,
        showCancel: false,
        confirmText: '知道了',
        confirmColor: '#2dd48e',
      });
    } else {
      wx.showToast({ title: `${name} 已入座`, icon: 'none', duration: 900 });
    }
  },

  /** 随机分座（首次直接洗牌；已分座则打开座位表或二次确认重排） */
  onTapRandomSeats() {
    if (this.data.activeCount < 2) {
      wx.showToast({ title: '至少需要 2 位在桌玩家才能分座', icon: 'none' });
      return;
    }

    if (this.data.hasAssignedSeats) {
      this.setData({ showSeatModal: true });
      return;
    }

    this.executeRandomSeats();
  },

  onReRandomizeSeats() {
    wx.showModal({
      title: '重新随机分座',
      content: '确认重新打乱当前所有在桌玩家的座位号吗？',
      confirmText: '重新分配',
      confirmColor: '#f0b94b',
      success: (res) => {
        if (res.confirm) {
          this.executeRandomSeats();
        }
      },
    });
  },

  executeRandomSeats() {
    const { seatList } = randomizeActiveSessionSeats();
    if (seatList.length === 0) return;
    wx.vibrateShort({ type: 'medium' });
    this.syncSession();
    this.setData({ showSeatModal: true });
  },

  onCloseSeatModal() {
    this.setData({ showSeatModal: false });
  },

  onCopySeatList() {
    const { session, seatList } = this.data;
    if (!session || seatList.length === 0) return;
    const lines = [
      `【${session.title} · 随机座位表】`,
      ...this.data.seatViews.map((seat) => {
        const tagText = getSeatTagText(seat);
        return `${seat.seatNumber}号位：${seat.name}${tagText ? `（${tagText}）` : ''}`;
      }),
    ];
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => {
        wx.showToast({ title: '座位表已复制', icon: 'success' });
      },
    });
  },

  /** 流水抽屉 */
  onOpenLogs() {
    this.setData({ showLogsDrawer: true });
  },

  onCloseLogs() {
    this.setData({ showLogsDrawer: false });
  },

  noop() {},

  /** 进入结算平账页 */
  onGoSettle() {
    const session = this.data.session;
    if (!session || session.players.length < 2) {
      wx.showToast({ title: '至少需要 2 位玩家才能结算', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/settle/settle' });
  },

  /** 构造当前桌面战况的分享内容，并清掉「未同步变动」提醒 */
  getCurrentSharePayload(mode: 'snapshot' | 'handover' = 'snapshot') {
    const session = this.data.session;
    if (!session) {
      return {
        title: '好友桌游计分 · 纯本地快捷记分',
        path: '/pages/home/home',
      };
    }
    const payload = buildShareCardPayload(session, mode);
    markActiveSessionShared();
    this.setData({ unsyncedShareCount: 0, showLogsDrawer: false });
    return payload;
  },

  /** 转发当前桌面战况快照或移交记分卡片到微信群/好友 */
  onShareAppMessage(options?: { from: 'button' | 'menu'; target?: any }) {
    const shareType = options?.target?.dataset?.shareType;
    const mode = shareType === 'handover' ? 'handover' : 'snapshot';
    return this.getCurrentSharePayload(mode);
  },

  /** 分享到朋友圈：快照参数放进 query，打开时由 onLoad 转到快照页 */
  onShareTimeline() {
    const payload = this.getCurrentSharePayload('snapshot');
    return {
      title: payload.title,
      query: getShareQuery(payload.path),
    };
  },
});
