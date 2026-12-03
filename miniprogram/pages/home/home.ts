import { FrequentPlayer, Session } from '../../types/index';
import { formatScore, getDefaultSessionTitle } from '../../utils/format';
import { enableShareMenu } from '../../utils/share';
import {
  closeActiveSession,
  createSession,
  getActiveSession,
  getActiveSessions,
  getFrequentPlayers,
  getHistorySessions,
  switchActiveSession,
} from '../../utils/storage';

const BLIND_PRESETS = ['1/2', '2/5', '5/10', '10/20'];
const BUYIN_PRESETS = [100, 200, 500, 1000];

interface ActiveSessionItem {
  id: string;
  title: string;
  blindLevel: string;
  playerCount: number;
  totalBuyInText: string;
  isCurrent: boolean;
}

Page({
  data: {
    activeSession: null as Session | null,
    activeSessions: [] as ActiveSessionItem[],
    activeTotalBuyIn: '0',
    historyCount: 0,

    // 新对局配置表单
    title: '',
    defaultTitlePlaceholder: getDefaultSessionTitle(),
    blindPresets: BLIND_PRESETS,
    blindLevel: '1/2',
    customBlind: '',

    buyInPresets: BUYIN_PRESETS,
    baseBuyIn: 200,
    customBuyIn: '',

    // 预选入座玩家
    frequentPlayers: [] as FrequentPlayer[],
    selectedPlayerNames: [] as string[],
    showPlayerPicker: false,
  },

  onLoad() {
    enableShareMenu();
  },

  onShow() {
    this.refreshState();
  },

  refreshState() {
    const active = getActiveSession();
    const activeSessions: ActiveSessionItem[] = getActiveSessions().map((s) => ({
      id: s.id,
      title: s.title,
      blindLevel: s.blindLevel,
      playerCount: s.players.length,
      totalBuyInText: formatScore(
        s.players.reduce((sum, p) => sum + p.totalBuyIn, 0)
      ),
      isCurrent: s.id === active?.id,
    }));
    const history = getHistorySessions();
    const frequentPlayers = getFrequentPlayers();

    let totalBuyIn = 0;
    if (active) {
      totalBuyIn = active.players.reduce((sum, p) => sum + p.totalBuyIn, 0);
    }

    this.setData({
      activeSession: active,
      activeSessions,
      activeTotalBuyIn: formatScore(totalBuyIn),
      historyCount: history.length,
      frequentPlayers,
      defaultTitlePlaceholder: getDefaultSessionTitle(),
    });
  },

  onTitleInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ title: e.detail.value });
  },

  onSelectBlindPreset(e: WechatMiniprogram.CustomEvent) {
    const blind = String(e.currentTarget.dataset.blind);
    this.setData({ blindLevel: blind, customBlind: '' });
  },

  onCustomBlindInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const val = e.detail.value.trim();
    this.setData({
      customBlind: e.detail.value,
      blindLevel: val || '1/2',
    });
  },

  onSelectBuyInPreset(e: WechatMiniprogram.CustomEvent) {
    const amount = Number(e.currentTarget.dataset.amount);
    this.setData({ baseBuyIn: amount, customBuyIn: '' });
  },

  onCustomBuyInInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const raw = e.detail.value;
    const num = Number(raw);
    this.setData({
      customBuyIn: raw,
      baseBuyIn: !Number.isNaN(num) && num > 0 ? num : this.data.baseBuyIn,
    });
  },

  onOpenPlayerPicker() {
    this.setData({ showPlayerPicker: true });
  },

  onClosePlayerPicker() {
    this.setData({ showPlayerPicker: false });
  },

  onAddSelectedPlayer(e: WechatMiniprogram.CustomEvent<{ name: string }>) {
    const name = (e.detail.name || '').trim();
    if (!name) return;
    if (this.data.selectedPlayerNames.includes(name)) {
      wx.showToast({ title: `「${name}」已在入座名单中`, icon: 'none' });
      return;
    }
    this.setData({
      selectedPlayerNames: [...this.data.selectedPlayerNames, name],
    });
    wx.showToast({ title: `已添加 ${name}`, icon: 'none', duration: 900 });
  },

  onRemoveSelectedPlayer(e: WechatMiniprogram.CustomEvent) {
    const name = String(e.currentTarget.dataset.name);
    this.setData({
      selectedPlayerNames: this.data.selectedPlayerNames.filter((n) => n !== name),
    });
  },

  onResumeActive() {
    const id = this.data.activeSession?.id;
    wx.navigateTo({
      url: id ? `/pages/table/table?id=${id}` : '/pages/table/table',
    });
  },

  /** 进入某一场进行中的对局 */
  onSwitchSession(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    if (!id) return;
    const target = switchActiveSession(id);
    if (!target) {
      wx.showToast({ title: '该对局已不存在', icon: 'none' });
      this.refreshState();
      return;
    }
    wx.navigateTo({ url: `/pages/table/table?id=${id}` });
  },

  /** 关闭某一场进行中的对局，不影响其它对局 */
  onCloseSession(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const target = this.data.activeSessions.find((s) => s.id === id);
    if (!id || !target) return;
    wx.showModal({
      title: '关闭对局',
      content: `关闭「${target.title}」后，该场未结算记录将被清空且无法恢复；其它对局不受影响。确认关闭吗？`,
      confirmText: '确认关闭',
      confirmColor: '#f26c6c',
      success: (res) => {
        if (res.confirm) {
          closeActiveSession(id);
          this.refreshState();
          wx.showToast({ title: '对局已关闭', icon: 'none' });
        }
      },
    });
  },

  onStartSession() {
    const customNum = Number(this.data.customBuyIn);
    const finalBuyIn =
      this.data.customBuyIn.trim() !== '' ? customNum : this.data.baseBuyIn;

    if (Number.isNaN(finalBuyIn) || finalBuyIn <= 0) {
      wx.showToast({ title: '单手默认积分必须大于 0', icon: 'none' });
      return;
    }

    const session = createSession({
      title: this.data.title,
      blindLevel: this.data.blindLevel,
      baseBuyIn: finalBuyIn,
      initialPlayerNames: this.data.selectedPlayerNames,
    });
    this.setData({ title: '', selectedPlayerNames: [] });
    wx.navigateTo({ url: `/pages/table/table?id=${session.id}` });
    wx.showToast({ title: '新对局已开启，原对局已保留', icon: 'none' });
  },

  onGoHistory() {
    wx.navigateTo({ url: '/pages/history/history' });
  },

  /** 页面需声明 onShareAppMessage，右上角菜单的「转发给朋友」才会启用 */
  onShareAppMessage() {
    return {
      title: '好友桌游计分 · 纯本地快捷记分，约局记分一秒上手',
      path: '/pages/home/home',
    };
  },

  /** 朋友圈分享不支持自定义 path，打开时仍进入当前页面 */
  onShareTimeline() {
    return {
      title: '好友桌游计分 · 纯本地快捷记分，约局记分一秒上手',
    };
  },
});
