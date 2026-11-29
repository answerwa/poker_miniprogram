/** 积分计算统一放大倍率（支持最多 1 位小数，消除浮点精度误差） */
export const SCORE_SCALE = 10;

/** 生成唯一 ID */
export function generateId(prefix = 'id'): string {
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${timePart}_${randPart}`;
}

/** 将数值规整为最多 1 位小数，并消除 -0 */
export function roundScore(value: number): number {
  const rounded = Math.round(value * SCORE_SCALE) / SCORE_SCALE;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 格式化积分数值（整数不带 .0，小数保留 1 位） */
export function formatScore(value: number): string {
  const v = roundScore(value);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** 格式化带符号的净胜分（如 +200 / -50 / 0） */
export function formatSignedScore(value: number): string {
  const v = roundScore(value);
  if (v > 0) return `+${formatScore(v)}`;
  if (v < 0) return formatScore(v);
  return '0';
}

/** 格式化带入手数（如 1 / 2.5） */
export function formatHands(totalBuyIn: number, baseBuyIn: number): string {
  if (baseBuyIn <= 0) return '0';
  const hands = Math.round((totalBuyIn / baseBuyIn) * 10) / 10;
  return Number.isInteger(hands) ? String(hands) : hands.toFixed(1);
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 格式化时间 HH:mm */
export function formatTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 格式化日期时间 YYYY-MM-DD HH:mm */
export function formatDateTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 格式化短日期 MM/DD */
export function formatShortDate(timestamp: number): string {
  const d = new Date(timestamp);
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
}

/** 生成默认牌局标题，如 "11月29日 牌局" */
export function getDefaultSessionTitle(timestamp = Date.now()): string {
  const d = new Date(timestamp);
  return `${d.getMonth() + 1}月${d.getDate()}日 牌局`;
}
