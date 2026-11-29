import { formatHands, formatScore, formatSignedScore, roundScore } from '../../utils/format';

Component({
  options: {
    addGlobalClass: true,
  },
  properties: {
    player: {
      type: Object,
      value: {},
    },
    baseBuyIn: {
      type: Number,
      value: 200,
    },
  },
  data: {
    avatarText: '',
    seatLabel: '',
    handsText: '0',
    totalBuyInText: '0',
    cashOutText: '0',
    netText: '0',
    netClass: '',
    oneHandLabel: '+1手',
    twoHandsLabel: '+2手',
  },
  observers: {
    'player, baseBuyIn': function (player: any, baseBuyIn: number) {
      if (!player || !player.name) return;
      const totalBuyIn = Number(player.totalBuyIn || 0);
      const cashOut = player.cashOut === null || player.cashOut === undefined ? null : Number(player.cashOut);
      const net = cashOut !== null ? roundScore(cashOut - totalBuyIn) : 0;

      const seatNum =
        !player.isCashedOut && typeof player.seatNumber === 'number'
          ? player.seatNumber
          : null;

      this.setData({
        avatarText:
          seatNum !== null
            ? String(seatNum)
            : String(player.name).trim().slice(0, 1).toUpperCase(),
        seatLabel: seatNum !== null ? `${seatNum}号位` : '',
        handsText: formatHands(totalBuyIn, baseBuyIn),
        totalBuyInText: formatScore(totalBuyIn),
        cashOutText: cashOut !== null ? formatScore(cashOut) : '-',
        netText: formatSignedScore(net),
        netClass: net > 0 ? 'text-positive' : net < 0 ? 'text-negative' : 'text-secondary',
        oneHandLabel: `+1手 (${formatScore(baseBuyIn)})`,
        twoHandsLabel: `+2手 (${formatScore(roundScore(baseBuyIn * 2))})`,
      });
    },
  },
  methods: {
    onAddOneHand() {
      this.triggerEvent('buyin', {
        playerId: this.properties.player.id,
        amount: this.properties.baseBuyIn,
      });
    },
    onAddTwoHands() {
      this.triggerEvent('buyin', {
        playerId: this.properties.player.id,
        amount: roundScore(this.properties.baseBuyIn * 2),
      });
    },
    onCustomBuyIn() {
      this.triggerEvent('custombuyin', {
        player: this.properties.player,
      });
    },
    onEarlyCashOut() {
      this.triggerEvent('cashout', {
        player: this.properties.player,
      });
    },
  },
});
