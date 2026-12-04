/** 座位示意图上的标记 */
export interface SeatTag {
  text: string;
  tone: 'dealer';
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
 * 按座次把玩家均匀铺在椭圆桌面上，只在 1 号位标记 D（dealer，发牌位）。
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
      tags.push({ text: 'D', tone: 'dealer' });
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
