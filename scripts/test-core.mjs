import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());
const MINIPROGRAM_DIR = path.join(ROOT, 'miniprogram');

// 为 Node 24 原生 TS 执行注册无后缀相对路径解析钩子
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !specifier.endsWith('.ts') &&
      !specifier.endsWith('.js') &&
      context.parentURL
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidate = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const storage = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/storage.ts')).href);
const settlement = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/settlement.ts')).href);
const stats = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/stats.ts')).href);
const snapshot = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/snapshot.ts')).href);

// 1. 注入内存存储适配器测试完整牌局与 Undo 流程
const mem = new Map();
storage.setStorageAdapter({
  get: (k) => (mem.has(k) ? JSON.parse(JSON.stringify(mem.get(k))) : null),
  set: (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  remove: (k) => mem.delete(k),
});

storage.initStorage();
const s1 = storage.createSession({
  title: '周五常规局',
  blindLevel: '1/2',
  baseBuyIn: 200,
  initialPlayerNames: ['张三', '李四', '王五'],
});
assert.equal(s1.players.length, 3);
assert.equal(storage.getActiveSession().id, s1.id);

// 中途新增玩家
const addRes = storage.addPlayerToActiveSession('赵六', 100);
assert.equal(addRes.error, undefined);
assert.equal(addRes.session.players.length, 4);

// 张三追加 0.5 手（100 分），李四提前结账 350 分
const pZhang = addRes.session.players[0];
const pLi = addRes.session.players[1];
storage.recordPlayerBuyIn(pZhang.id, 100);
let cur = storage.recordPlayerCashOut(pLi.id, 350);
assert.equal(cur.players.find((p) => p.id === pZhang.id).totalBuyIn, 300);
assert.equal(cur.players.find((p) => p.id === pLi.id).isCashedOut, true);
assert.equal(cur.players.find((p) => p.id === pLi.id).cashOut, 350);

// 撤销最近一条（李四提前结账）
const undo1 = storage.undoLastAction();
assert.equal(undo1.undoneLog.type, 'cashout');
assert.equal(undo1.session.players.find((p) => p.id === pLi.id).isCashedOut, false);
assert.equal(undo1.session.players.find((p) => p.id === pLi.id).cashOut, null);

// 再撤销一条（张三追加 0.5 手）
const undo2 = storage.undoLastAction();
assert.equal(undo2.undoneLog.type, 'rebuy');
assert.equal(undo2.session.players.find((p) => p.id === pZhang.id).totalBuyIn, 200);

// 验证未同步转发提醒计数：未转发过 -> 转发清零 -> 追加带入 -> 撤销再记分
assert.equal(snapshot.getUnsyncedShareCount(storage.getActiveSession()), 4);
const shared = storage.markActiveSessionShared();
assert.equal(snapshot.getUnsyncedShareCount(shared), 0);
const afterBuyIn = storage.recordPlayerBuyIn(pZhang.id, 200);
assert.equal(snapshot.getUnsyncedShareCount(afterBuyIn), 1);
storage.undoLastAction();
assert.equal(snapshot.getUnsyncedShareCount(storage.getActiveSession()), 0);
const afterRebuyAgain = storage.recordPlayerBuyIn(pZhang.id, 100);
assert.equal(snapshot.getUnsyncedShareCount(afterRebuyAgain), 1);
storage.undoLastAction();
console.log('[PASS] storage.ts 牌局持久化、Undo 回滚与未同步转发计数测试通过');

// 2. 测试差额平账（均摊 & 按盈利比例）严格零和
const unbalancedPlayers = [
  { id: '1', name: 'A', totalBuyIn: 200, cashOut: 500, isCashedOut: true }, // +300
  { id: '2', name: 'B', totalBuyIn: 200, cashOut: 300, isCashedOut: true }, // +100
  { id: '3', name: 'C', totalBuyIn: 200, cashOut: 50, isCashedOut: true },  // -150
  { id: '4', name: 'D', totalBuyIn: 200, cashOut: 0, isCashedOut: true },   // -200
];
// 总带入 800，总剩余 850，多水 +50
const summaryBefore = settlement.calculateSettlementSummary(unbalancedPlayers);
assert.equal(summaryBefore.diff, 50);
assert.equal(summaryBefore.isBalanced, false);

const eqAdjusted = settlement.applyDiffAdjustment(unbalancedPlayers, 'equal');
const eqSummary = settlement.calculateSettlementSummary(eqAdjusted);
assert.equal(eqSummary.diff, 0);
assert.equal(eqSummary.isBalanced, true);

const ratioAdjusted = settlement.applyDiffAdjustment(unbalancedPlayers, 'profit_ratio');
const ratioSummary = settlement.calculateSettlementSummary(ratioAdjusted);
assert.equal(ratioSummary.diff, 0);
assert.equal(ratioSummary.isBalanced, true);
// 验证亏损玩家 C 和 D 在按盈利比例分摊时未被额外扣减
assert.equal(ratioAdjusted[2].cashOut, 50);
assert.equal(ratioAdjusted[3].cashOut, 0);
console.log('[PASS] settlement.ts 差额均摊与按盈利比例平账严格零和测试通过');

// 3. 测试最优划转算法（等额直消 + 最大额贪心 + 0.5 小数精度）
const exactMatchPlayers = [
  { id: '1', name: 'A', totalBuyIn: 200, cashOut: 350.5, isCashedOut: true }, // +150.5
  { id: '2', name: 'B', totalBuyIn: 200, cashOut: 49.5, isCashedOut: true },  // -150.5
  { id: '3', name: 'C', totalBuyIn: 200, cashOut: 300, isCashedOut: true },   // +100
  { id: '4', name: 'D', totalBuyIn: 200, cashOut: 140, isCashedOut: true },   // -60
  { id: '5', name: 'E', totalBuyIn: 200, cashOut: 160, isCashedOut: true },   // -40
];
const transfers = settlement.calculateOptimalTransfers(exactMatchPlayers);
// A-B 等额直消（1 笔），D->C 60、E->C 40（2 笔），总计 3 笔（优于普通 N-1 = 4 笔）
assert.equal(transfers.length, 3);
const totalTransferred = transfers.reduce((s, t) => s + t.amount, 0);
assert.equal(Math.round(totalTransferred * 10) / 10, 250.5);

// 验证每位玩家划转后净值严格归零
const netMap = new Map(
  exactMatchPlayers.map((p) => [p.id, Math.round((p.cashOut - p.totalBuyIn) * 10)])
);
for (const t of transfers) {
  const scaled = Math.round(t.amount * 10);
  netMap.set(t.fromPlayerId, netMap.get(t.fromPlayerId) + scaled);
  netMap.set(t.toPlayerId, netMap.get(t.toPlayerId) - scaled);
}
for (const val of netMap.values()) {
  assert.equal(val, 0);
}
console.log('[PASS] settlement.ts 最优积分划转算法（等额剪枝 + 小数精度）测试通过');

// 3.5 测试茶水/场地分摊（盈利起摊线 500 + 均摊/按盈利比例 + 垫付人/公账划转零和）
const teahousePlayers = [
  { id: '1', name: '张三', totalBuyIn: 200, cashOut: 800, isCashedOut: true }, // +600
  { id: '2', name: '李四', totalBuyIn: 200, cashOut: 400, isCashedOut: true }, // +200
  { id: '3', name: '王五', totalBuyIn: 200, cashOut: 0, isCashedOut: true },   // -200
  { id: '4', name: '赵六', totalBuyIn: 600, cashOut: 0, isCashedOut: true },   // -600
];

// 起摊线 500：仅张三（+600 >= 500）参与分摊 100 分
const sharesHighLine = settlement.calculateVenueSplitShares(teahousePlayers, 100, 500, 'equal');
assert.equal(sharesHighLine.length, 1);
assert.equal(sharesHighLine[0].playerName, '张三');
assert.equal(sharesHighLine[0].amount, 100);

// 起摊线 0（全部水上）：张三(+600)与李四(+200)按盈利比例 3:1 分摊 100 分 -> 75 / 25
const sharesRatio = settlement.calculateVenueSplitShares(teahousePlayers, 100, 0, 'profit_ratio');
assert.equal(sharesRatio.length, 2);
assert.equal(sharesRatio[0].amount, 75);
assert.equal(sharesRatio[1].amount, 25);

// 起摊线 1000：无人达线返回空
assert.equal(settlement.calculateVenueSplitShares(teahousePlayers, 100, 1000, 'equal').length, 0);

// 公用积分池模式划转验证（张三实收 +500，李四 +200，公用积分池 +100，王五 -200，赵六 -600）
const venueConfigPublic = {
  enabled: true,
  totalAmount: 100,
  profitThreshold: 500,
  splitMode: 'equal',
  shares: sharesHighLine,
};
const venueTransfers = settlement.calculateOptimalTransfers(teahousePlayers, venueConfigPublic);
const venueTarget = venueTransfers.find((t) => t.toPlayerName === '公用积分池');
assert.ok(venueTarget && venueTarget.amount === 100);

// 指定垫付人（李四垫付 100 分）：李四实收变为 +300，无公账虚拟节点
const venueConfigPayer = {
  ...venueConfigPublic,
  payerPlayerId: '2',
  payerName: '李四',
};
const payerTransfers = settlement.calculateOptimalTransfers(teahousePlayers, venueConfigPayer);
assert.equal(payerTransfers.some((t) => t.toPlayerId === '__venue__'), false);
const liReceived = payerTransfers
  .filter((t) => t.toPlayerId === '2')
  .reduce((s, t) => s + t.amount, 0);
assert.equal(liReceived, 300);

// 验证含茶水/场地分摊的战报快照编解码往返一致
const venueSession = {
  id: 'vs_test',
  title: '茶馆局',
  blindLevel: '2/5',
  baseBuyIn: 200,
  status: 'settled',
  players: teahousePlayers,
  logs: [],
  createdAt: Date.now(),
  settledAt: Date.now(),
  venueSplit: venueConfigPayer,
};
const encodedVenue = snapshot.encodeSessionSnapshot(venueSession);
const decodedVenue = snapshot.decodeSessionSnapshot(encodedVenue);
assert.ok(decodedVenue.venueSplit);
assert.equal(decodedVenue.venueSplit.totalAmount, 100);
assert.equal(decodedVenue.venueSplit.profitThreshold, 500);
assert.equal(decodedVenue.venueSplit.payerName, '李四');
assert.equal(decodedVenue.venueSplit.shares[0].amount, 100);
console.log('[PASS] settlement.ts & snapshot.ts 茶水/场地分摊与起摊线逻辑测试通过');

// 4. 测试归档与历史战绩聚合
const settled = storage.settleActiveSession(ratioAdjusted, settlement.calculateOptimalTransfers(ratioAdjusted));
assert.equal(settled.status, 'settled');
assert.equal(storage.getActiveSession(), null);
assert.equal(storage.getHistorySessions().length, 1);

const careerStats = stats.computeAllPlayerStats(storage.getHistorySessions());
assert.equal(careerStats.length, 4);
assert.equal(careerStats[0].name, 'A');
assert.equal(careerStats[0].winRate, 100);
console.log('[PASS] stats.ts 历史战绩统计与常用玩家库沉淀测试通过');

// 4.5 测试小程序卡片战况快照编解码与容错
const sharePayload = snapshot.buildShareCardPayload(settled);
assert.ok(sharePayload.title.includes('周五常规局'));
assert.ok(sharePayload.path.startsWith('/pages/snapshot/snapshot?d='));
const encodedParam = sharePayload.path.split('?d=')[1];
assert.ok(encodedParam.length < 1500, `分享路径参数应保持精简，当前长度 ${encodedParam.length}`);

// 同时验证未解码（编码态）与微信自动解码态
const decodedFromEncoded = snapshot.decodeSessionSnapshot(encodedParam);
const decodedFromRawJson = snapshot.decodeSessionSnapshot(decodeURIComponent(encodedParam));
assert.equal(decodedFromEncoded.title, '周五常规局');
assert.equal(decodedFromEncoded.status, 'settled');
assert.equal(decodedFromEncoded.players.length, 4);
assert.deepEqual(decodedFromEncoded.players, decodedFromRawJson.players);
assert.equal(snapshot.decodeSessionSnapshot('corrupted%%%data'), null);
assert.equal(snapshot.decodeSessionSnapshot(undefined), null);

// 4.6 测试提前离场移交记分卡片与接手导入（含交接前流水锁定防误撤销）
const activeBeforeHandover = storage.createSession({
  title: '周六移交局',
  blindLevel: '2/5',
  baseBuyIn: 500,
  initialPlayerNames: ['甲', '乙'],
});
storage.recordPlayerCashOut(activeBeforeHandover.players[1].id, 750);
const latestBeforeHandover = storage.getActiveSession();
const handoverCard = snapshot.buildShareCardPayload(latestBeforeHandover, 'handover');
assert.ok(handoverCard.title.includes('【移交记分】'));
assert.ok(handoverCard.path.includes('&handover=1'));

const handoverParam = handoverCard.path.split('?d=')[1].split('&')[0];
const decodedHandover = snapshot.decodeSessionSnapshot(handoverParam);
const takenOver = storage.importActiveSessionFromSnapshot(decodedHandover);
assert.equal(takenOver.status, 'active');
assert.equal(takenOver.players.length, 2);
assert.equal(takenOver.players[1].isCashedOut, true);
assert.equal(takenOver.players[1].cashOut, 750);
// 刚接手时，交接前流水已锁定不可撤销，且未同步角标为 0
assert.equal(storage.canUndoActiveSession(takenOver), false);
assert.equal(storage.undoLastAction().undoneLog, null);
assert.equal(snapshot.getUnsyncedShareCount(takenOver), 0);
// 接手后新增带入，可正常撤销且不会越过交接基线
storage.recordPlayerBuyIn(takenOver.players[0].id, 500);
assert.equal(storage.canUndoActiveSession(storage.getActiveSession()), true);
assert.equal(storage.getActiveSession().players[0].totalBuyIn, 1000);
const undonePostHandover = storage.undoLastAction();
assert.ok(undonePostHandover.undoneLog);
assert.equal(undonePostHandover.session.players[0].totalBuyIn, 500);
assert.equal(storage.canUndoActiveSession(storage.getActiveSession()), false);
storage.abandonActiveSession();
console.log('[PASS] snapshot.ts & storage.ts 移交记分卡片与一键接手测试通过');

// 4.7 测试随机分座与中途加入自动分座（满桌插下家 + 离桌空位补入）
storage.createSession({
  title: '随机分座测试局',
  blindLevel: '1/2',
  baseBuyIn: 200,
  initialPlayerNames: ['小王', '小李', '小张', '小赵'],
});
const seatRes = storage.randomizeActiveSessionSeats();
assert.equal(seatRes.seatList.length, 4);
assert.deepEqual(
  seatRes.seatList.map((s) => s.seatNumber),
  [1, 2, 3, 4]
);

// 满桌中途加入新玩家「小周」：应随机插入某位在桌玩家下家，座位号保持严格 1..5
const late1 = storage.addPlayerToActiveSession('小周', 200);
assert.ok(late1.assignedSeatMessage && late1.assignedSeatMessage.includes('下家'));
const seatsAfterLate1 = late1.session.players
  .filter((p) => !p.isCashedOut)
  .map((p) => p.seatNumber);
assert.deepEqual(seatsAfterLate1, [1, 2, 3, 4, 5]);

// 模拟 2 号位玩家提前结账空出 2 号位，再加入新玩家「小吴」：应优先补入 2 号空位
const seat2Player = late1.session.players.find((p) => p.seatNumber === 2);
storage.recordPlayerCashOut(seat2Player.id, 200);
const late2 = storage.addPlayerToActiveSession('小吴', 200);
assert.ok(late2.assignedSeatMessage && late2.assignedSeatMessage.includes('2号位'));
assert.equal(
  late2.session.players.find((p) => p.name === '小吴').seatNumber,
  2
);
storage.abandonActiveSession();
console.log('[PASS] storage.ts 随机分座与中途自动分座测试通过');

// 4.1 分享工具：朋友圈 query 提取与快照参数跳转
const share = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/share.ts')).href);
assert.equal(share.getShareQuery('/pages/snapshot/snapshot?d=abc&handover=1'), 'd=abc&handover=1');
assert.equal(share.getShareQuery('/pages/home/home'), '');
let redirectedUrl = '';
let shareMenus = [];
globalThis.wx = {
  redirectTo: ({ url }) => { redirectedUrl = url; },
  showShareMenu: (opts) => { shareMenus = opts.menus; },
};
assert.equal(share.redirectSnapshotQuery({}), false);
assert.equal(redirectedUrl, '');
assert.equal(share.redirectSnapshotQuery({ d: '%7B%22t%22%3A1%7D' }), true);
assert.equal(redirectedUrl, '/pages/snapshot/snapshot?d=%257B%2522t%2522%253A1%257D');
share.enableShareMenu();
assert.deepEqual(shareMenus, ['shareAppMessage', 'shareTimeline']);
console.log('[PASS] share.ts 分享菜单与朋友圈 query 跳转测试通过');

// 4.2 桌面座位布局：仅 1 号位 D（dealer）标记
const seatLayout = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/seat-layout.ts')).href);
const layout3 = seatLayout.buildSeatLayout([
  { seatNumber: 1, name: 'A' },
  { seatNumber: 2, name: 'B' },
  { seatNumber: 3, name: 'C' },
]);
assert.equal(layout3.length, 3);
assert.deepEqual(layout3[0].tags.map((t) => t.text), ['D']);
assert.deepEqual(layout3[1].tags.map((t) => t.text), []);
assert.deepEqual(layout3[2].tags.map((t) => t.text), []);
assert.ok(layout3[0].positionStyle.includes('left:50.0%'));
assert.ok(layout3[0].positionStyle.includes('top:84.0%'));
const layout2 = seatLayout.buildSeatLayout([
  { seatNumber: 1, name: 'A' },
  { seatNumber: 2, name: 'B' },
]);
assert.deepEqual(layout2[0].tags.map((t) => t.text), ['D']);
assert.deepEqual(layout2[1].tags.map((t) => t.text), []);
assert.equal(seatLayout.getSeatTagText(layout2[0]), 'D');
console.log('[PASS] seat-layout.ts 桌面座位布局与 D 发牌位标记测试通过');

// 4.3 多场进行中对局并存、切换、关闭与旧版单局迁移
while (storage.getActiveSession()) storage.closeActiveSession();
const multiA = storage.createSession({
  title: '同时进行的 A 局',
  blindLevel: '1/2',
  baseBuyIn: 100,
  initialPlayerNames: ['甲', '乙'],
});
const multiB = storage.createSession({
  title: '同时进行的 B 局',
  blindLevel: '2/5',
  baseBuyIn: 200,
  initialPlayerNames: ['丙', '丁'],
});
assert.equal(storage.getActiveSessions().length, 2);
assert.equal(storage.getActiveSession().id, multiB.id);

const bPlayer = multiB.players[0];
const bAfter = storage.recordPlayerBuyIn(bPlayer.id, 50);
assert.equal(bAfter.id, multiB.id);
assert.equal(
  storage.getActiveSessionById(multiA.id).logs.length,
  multiA.logs.length
);

assert.equal(storage.switchActiveSession(multiA.id).id, multiA.id);
const aAfter = storage.recordPlayerBuyIn(multiA.players[0].id, 25);
assert.equal(aAfter.id, multiA.id);
assert.equal(
  storage.getActiveSessionById(multiB.id).logs.length,
  bAfter.logs.length
);

storage.closeActiveSession();
assert.equal(storage.getActiveSessions().length, 1);
assert.equal(storage.getActiveSession().id, multiB.id);
while (storage.getActiveSession()) storage.closeActiveSession();

// 模拟旧版本单局缓存，验证升级后自动迁移为多局列表
mem.set('POKER_SCORER_ACTIVE_SESSION', {
  ...multiA,
  id: 'legacy-session',
  title: '旧版单局',
  status: 'active',
});
mem.delete('POKER_SCORER_ACTIVE_SESSIONS');
mem.delete('POKER_SCORER_CURRENT_ACTIVE_ID');
mem.delete('POKER_SCORER_SCHEMA_VERSION');
storage.initStorage();
assert.equal(storage.getActiveSessions().length, 1);
assert.equal(storage.getActiveSession().id, 'legacy-session');
while (storage.getActiveSession()) storage.closeActiveSession();
console.log('[PASS] storage.ts 多场进行中对局并存/切换/关闭与旧版迁移测试通过');

// 4.4 版本更新：下载完成后弹窗提示，用户确认才重启生效
const updateUtil = await import(pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/update.ts')).href);
let updateReadyListener = null;
let updateFailedListener = null;
let applyCount = 0;
let updateModal = null;
let updateToast = null;
updateUtil.setupAppUpdate({
  getUpdateManager: () => ({
    onCheckForUpdate: () => {},
    onUpdateReady: (fn) => { updateReadyListener = fn; },
    onUpdateFailed: (fn) => { updateFailedListener = fn; },
    applyUpdate: () => { applyCount += 1; },
  }),
  showModal: (opts) => { updateModal = opts; },
  showToast: (opts) => { updateToast = opts; },
});
assert.equal(typeof updateReadyListener, 'function');
assert.equal(typeof updateFailedListener, 'function');
assert.equal(applyCount, 0);
updateReadyListener();
assert.ok(updateModal.title.includes('新版本'));
assert.ok(updateModal.content.includes('重启'));
assert.equal(updateModal.confirmText, '立即重启');
assert.equal(applyCount, 0);
updateModal.success({ confirm: false, cancel: true });
assert.equal(applyCount, 0);
updateModal.success({ confirm: true, cancel: false });
assert.equal(applyCount, 1);
updateFailedListener();
assert.ok(updateToast.title.includes('下载失败'));
console.log('[PASS] update.ts 版本更新弹窗与确认重启逻辑测试通过');

// 5. 全量合规红线扫描（严禁敏感词汇及棋牌/线下场馆联想词）
const BANNED_WORDS = ['钱', '现金', '人民币', '¥', '赌博', '博彩', '下注', '茶水', '茶费', '场地', '垫付', '水上', '德州', '牌局', '牌桌'];
function scanDir(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDir(full);
    } else if (/\.(ts|wxml|wxss|json)$/.test(entry.name)) {
      const content = fs.readFileSync(full, 'utf8');
      for (const word of BANNED_WORDS) {
        assert.equal(
          content.includes(word),
          false,
          `合规检查失败：文件 ${full} 包含敏感词「${word}」`
        );
      }
    }
  }
}
scanDir(MINIPROGRAM_DIR);
console.log('[PASS] 全量代码与界面文案合规红线扫描通过（0 敏感词）');
