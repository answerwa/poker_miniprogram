/** 版本更新管理器对象（与微信 UpdateManager 接口一致，便于注入测试） */
export interface UpdateManagerLike {
  onCheckForUpdate(listener: (res: { hasUpdate: boolean }) => void): void;
  onUpdateReady(listener: () => void): void;
  onUpdateFailed(listener: () => void): void;
  applyUpdate(): void;
}

interface ModalOptions {
  title?: string;
  content?: string;
  confirmText?: string;
  cancelText?: string;
  success?: (res: { confirm: boolean; cancel: boolean }) => void;
}

interface UpdateOptions {
  getUpdateManager?: () => UpdateManagerLike | null;
  showModal?: (options: ModalOptions) => void;
  showToast?: (options: { title: string; icon?: 'none' | 'success' | 'error' }) => void;
}

export const UPDATE_TITLE = '发现新版本';
export const UPDATE_CONTENT =
  '新版本已下载完成，重启后即可使用。当前记分数据已保存在本地，重启不会丢失。';
export const UPDATE_CONFIRM_TEXT = '立即重启';
export const UPDATE_CANCEL_TEXT = '稍后再说';
export const UPDATE_FAILED_TITLE = '新版本下载失败，请稍后重试';

/**
 * 注册版本更新监听。
 * 微信在每次启动（含热启动）时自动检查更新并下载，开发者无需主动触发；
 * 下载完成后弹窗询问，用户确认才调用 applyUpdate 重启到新版本。
 * 基础库 1.9.90+ 支持，低版本静默跳过。
 */
export function setupAppUpdate(options?: UpdateOptions): void {
  const getManager =
    options?.getUpdateManager ??
    (() => {
      const api = wx.getUpdateManager;
      return typeof api === 'function' ? api.call(wx) : null;
    });
  const modal =
    options?.showModal ?? ((opts: ModalOptions) => wx.showModal(opts));
  const toast =
    options?.showToast ??
    ((opts: { title: string; icon?: 'none' | 'success' | 'error' }) =>
      wx.showToast(opts));

  const manager = getManager();
  if (!manager) return;

  // 仅记录检查结果，不主动弹窗；等下载完成再提示
  manager.onCheckForUpdate(() => {});

  manager.onUpdateReady(() => {
    modal({
      title: UPDATE_TITLE,
      content: UPDATE_CONTENT,
      confirmText: UPDATE_CONFIRM_TEXT,
      cancelText: UPDATE_CANCEL_TEXT,
      success: (res) => {
        if (res.confirm) manager.applyUpdate();
      },
    });
  });

  manager.onUpdateFailed(() => {
    toast({ title: UPDATE_FAILED_TITLE, icon: 'none' });
  });
}
