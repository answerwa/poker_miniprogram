/** 座位示意图上的标记 */
export interface SeatTag {
  text: string;
  tone: 'button' | 'small-blind' | 'big-blind';
}

/** 座位示意图上的单个座位 */
export interface SeatView {
  seatNumber: number;
  name: string;
  /** 直接绑定到元素的 position 样式 */
  positionStyle: string;
  tags: SeatTag[];
}

const RADIUS_X = 36;
const RADIUS_Y = 34;

/**
 * 按座次把玩家均匀铺在椭圆桌面上，并按常见规则标出 BTN / SB / BB：
 * - 3 人及以上：1 号 BTN、2 号 SB、3 号 BB；
 * - 2 人：1 号 BTN 兼 SB、2 号 BB；
 * - 1 人：只标 BTN。
 */
export function buildSeatLayout(
  seats: Array<{ seatNumber: number; name: string }>
): SeatView[] {
  const count = seats.length;
  if (count === 0) return [];

  return seats.map((seat, index) => {
    // 从正下方开始顺时针排布，1 号位在底部中间
    const angle = Math.PI / 2 - (index * 2 * Math.PI) / count;
    const left = 50 + RADIUS_X * Math.cos(angle);
    const top = 50 + RADIUS_Y * Math.sin(angle);

    const tags: SeatTag[] = [];
    if (seat.seatNumber === 1) {
      tags.push({ text: 'BTN', tone: 'button' });
    }
    if (count === 2) {
      if (seat.seatNumber === 1) tags.push({ text: 'SB', tone: 'small-blind' });
      if (seat.seatNumber === 2) tags.push({ text: 'BB', tone: 'big-blind' });
    } else if (count >= 3) {
      if (seat.seatNumber === 2) tags.push({ text: 'SB', tone: 'small-blind' });
      if (seat.seatNumber === 3) tags.push({ text: 'BB', tone: 'big-blind' });
    }

    return {
      seatNumber: seat.seatNumber,
      name: seat.name,
      positionStyle: `left:${left.toFixed(1)}%;top:${top.toFixed(1)}%;`,
      tags,
    };
  });
}

/** 复制座位表时把标记拼进文本 */
export function getSeatTagText(seat: SeatView): string {
  return seat.tags.map((tag) => tag.text).join('/');
}
