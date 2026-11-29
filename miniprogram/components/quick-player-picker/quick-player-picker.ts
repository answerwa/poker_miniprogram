import { FrequentPlayer } from '../../types/index';
import { formatScore, roundScore } from '../../utils/format';

Component({
  options: {
    addGlobalClass: true,
  },
  properties: {
    visible: {
      type: Boolean,
      value: false,
    },
    frequentPlayers: {
      type: Array,
      value: [] as FrequentPlayer[],
    },
    seatedNames: {
      type: Array,
      value: [] as string[],
    },
    baseBuyIn: {
      type: Number,
      value: 200,
    },
    /** 是否展示初始带入手数选择（牌桌中添加玩家时开启，首页选人时关闭） */
    showBuyInOption: {
      type: Boolean,
      value: true,
    },
  },
  data: {
    inputName: '',
    selectedHands: 1,
    buyInOptions: [] as Array<{ hands: number; label: string }>,
    displayFrequent: [] as Array<{ name: string; playCount: number; seated: boolean }>,
  },
  observers: {
    'visible, frequentPlayers, seatedNames, baseBuyIn': function (
      visible: boolean,
      frequentPlayers: FrequentPlayer[],
      seatedNames: string[],
      baseBuyIn: number
    ) {
      if (!visible) return;
      const seatedSet = new Set(seatedNames || []);
      const displayFrequent = (frequentPlayers || []).map((fp) => ({
        name: fp.name,
        playCount: fp.playCount,
        seated: seatedSet.has(fp.name),
      }));
      const buyInOptions = [
        { hands: 1, label: `1手 (${formatScore(baseBuyIn)})` },
        { hands: 0.5, label: `0.5手 (${formatScore(roundScore(baseBuyIn / 2))})` },
        { hands: 0, label: '暂不带入 (0)' },
      ];
      this.setData({
        displayFrequent,
        buyInOptions,
      });
    },
  },
  methods: {
    onClose() {
      this.setData({ inputName: '' });
      this.triggerEvent('close');
    },
    noop() {},
    onNameInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      this.setData({ inputName: e.detail.value });
    },
    onSelectHands(e: WechatMiniprogram.CustomEvent) {
      const hands = Number(e.currentTarget.dataset.hands);
      this.setData({ selectedHands: hands });
    },
    onPickFrequent(e: WechatMiniprogram.CustomEvent) {
      const { name, seated } = e.currentTarget.dataset as {
        name: string;
        seated: boolean;
      };
      if (seated) {
        wx.showToast({ title: `「${name}」已在座位中`, icon: 'none' });
        return;
      }
      const initialBuyIn = roundScore(this.properties.baseBuyIn * this.data.selectedHands);
      this.triggerEvent('add', { name, initialBuyIn });
    },
    onSubmitName() {
      const name = this.data.inputName.trim();
      if (!name) {
        wx.showToast({ title: '请输入玩家昵称', icon: 'none' });
        return;
      }
      const initialBuyIn = roundScore(this.properties.baseBuyIn * this.data.selectedHands);
      this.setData({ inputName: '' });
      this.triggerEvent('add', { name, initialBuyIn });
    },
  },
});
