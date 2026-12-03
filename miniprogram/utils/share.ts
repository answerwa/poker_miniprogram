/**
 * 分享相关的公共工具。
 *
 * 微信规则：
 * - 页面定义 onShareAppMessage 后，右上角「转发给朋友」才可用；
 * - 页面定义 onShareTimeline 后，右上角「分享到朋友圈」才可用；
 * - 朋友圈分享不支持自定义 path，只能把参数放进 query，
 *   打开时仍然进入「被分享的那个页面」。
 */

/** 同时开启右上角「转发给朋友」和「分享到朋友圈」入口 */
export function enableShareMenu() {
  wx.showShareMenu({
    menus: ['shareAppMessage', 'shareTimeline'],
  });
}

/** 从转发 path 中取出 ? 后面的 query，供 onShareTimeline 复用 */
export function getShareQuery(path: string): string {
  const index = path.indexOf('?');
  return index >= 0 ? path.slice(index + 1) : '';
}

/**
 * 若页面是被带快照参数的朋友圈/转发卡片打开，跳转到离线快照页。
 * 返回 true 表示已经接管跳转，调用方应立即 return。
 */
export function redirectSnapshotQuery(
  query: Record<string, string | undefined>
): boolean {
  const raw = query.d;
  if (!raw) return false;
  wx.redirectTo({
    url: `/pages/snapshot/snapshot?d=${encodeURIComponent(raw)}`,
  });
  return true;
}
