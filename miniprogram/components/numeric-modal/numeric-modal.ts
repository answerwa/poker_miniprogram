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
    title: {
      type: String,
      value: '输入积分',
    },
    subtitle: {
      type: String,
      value: '',
    },
    placeholder: {
      type: String,
      value: '请输入积分数值',
    },
    initialValue: {
      type: String,
      value: '',
    },
    allowZero: {
      type: Boolean,
      value: false,
    },
    quickAmounts: {
      type: Array,
      value: [] as number[],
    },
    confirmText: {
      type: String,
      value: '确认',
    },
  },
  data: {
    inputValue: '',
    quickOptions: [] as Array<{ label: string; value: string }>,
  },
  observers: {
    'visible, initialValue, quickAmounts': function (
      visible: boolean,
      initialValue: string,
      quickAmounts: number[]
    ) {
      if (!visible) return;
      const options = (quickAmounts || []).map((num) => ({
        label: formatScore(num),
        value: formatScore(num),
      }));
      this.setData({
        inputValue: initialValue || '',
        quickOptions: options,
      });
    },
  },
  methods: {
    onMaskTap() {
      this.triggerEvent('close');
    },
    noop() {
      // 阻止事件冒泡关闭弹窗
    },
    onInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      this.setData({ inputValue: e.detail.value });
    },
    onTapQuick(e: WechatMiniprogram.CustomEvent) {
      const value = String(e.currentTarget.dataset.value ?? '');
      this.setData({ inputValue: value });
    },
    onConfirm() {
      const raw = this.data.inputValue.trim();
      if (raw === '') {
        wx.showToast({ title: '请输入积分数值', icon: 'none' });
        return;
      }
      const num = Number(raw);
      if (Number.isNaN(num) || !Number.isFinite(num)) {
        wx.showToast({ title: '请输入有效数字', icon: 'none' });
        return;
      }
      if (num < 0 || (!this.properties.allowZero && num === 0)) {
        wx.showToast({
          title: this.properties.allowZero ? '积分不能小于 0' : '积分必须大于 0',
          icon: 'none',
        });
        return;
      }
      this.triggerEvent('confirm', { amount: roundScore(num) });
    },
  },
});
