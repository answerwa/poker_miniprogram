// 微信小程序全局 API 精简类型声明（安装 miniprogram-api-typings 后可无缝共存）
declare namespace WechatMiniprogram {
  interface UpdateManager {
    onCheckForUpdate(listener: (res: { hasUpdate: boolean }) => void): void;
    onUpdateReady(listener: () => void): void;
    onUpdateFailed(listener: () => void): void;
    applyUpdate(): void;
  }

  interface CustomEvent<Detail = Record<string, any>> {
    type: string;
    timeStamp: number;
    target: { id: string; dataset: Record<string, any> };
    currentTarget: { id: string; dataset: Record<string, any> };
    detail: Detail;
  }
}

declare function App<T extends Record<string, any>>(options: T): void;
declare function Page<D extends Record<string, any>, M extends Record<string, any>>(
  options: {
    data?: D;
    onLoad?: (query: Record<string, string | undefined>) => void;
    onShow?: () => void;
    onReady?: () => void;
    onHide?: () => void;
    onUnload?: () => void;
    onPullDownRefresh?: () => void;
    onShareAppMessage?: (options?: {
      from: 'button' | 'menu';
      target?: any;
    }) => {
      title?: string;
      path?: string;
      imageUrl?: string;
    };
    onShareTimeline?: () => {
      title?: string;
      query?: string;
      imageUrl?: string;
    };
    setData?: (data: Partial<D> & Record<string, any>, callback?: () => void) => void;
  } & M &
    ThisType<{ data: D; setData: (data: Record<string, any>, callback?: () => void) => void } & M>
): void;

declare function Component<
  P extends Record<string, any>,
  D extends Record<string, any>,
  M extends Record<string, any>
>(
  options: {
    options?: Record<string, any>;
    properties?: P;
    data?: D;
    observers?: Record<string, (...args: any[]) => void>;
    lifetimes?: {
      attached?: () => void;
      detached?: () => void;
      ready?: () => void;
    };
    methods?: M &
      ThisType<{
        data: D & { [K in keyof P]: any };
        properties: { [K in keyof P]: any };
        setData: (data: Record<string, any>, callback?: () => void) => void;
        triggerEvent: (name: string, detail?: any, options?: Record<string, any>) => void;
      } & M>;
  }
): void;

declare const wx: {
  getStorageSync(key: string): any;
  setStorageSync(key: string, data: any): void;
  removeStorageSync(key: string): void;
  navigateTo(options: { url: string; fail?: (err: any) => void }): void;
  redirectTo(options: { url: string; fail?: (err: any) => void }): void;
  switchTab(options: { url: string; fail?: (err: any) => void }): void;
  reLaunch(options: { url: string; fail?: (err: any) => void }): void;
  navigateBack(options?: { delta?: number }): void;
  showToast(options: {
    title: string;
    icon?: 'success' | 'error' | 'loading' | 'none';
    duration?: number;
  }): void;
  showModal(options: {
    title?: string;
    content?: string;
    showCancel?: boolean;
    cancelText?: string;
    confirmText?: string;
    confirmColor?: string;
    editable?: boolean;
    placeholderText?: string;
    success?: (res: { confirm: boolean; cancel: boolean; content?: string }) => void;
  }): void;
  showActionSheet(options: {
    itemList: string[];
    itemColor?: string;
    success?: (res: { tapIndex: number }) => void;
  }): void;
  setClipboardData(options: {
    data: string;
    success?: () => void;
  }): void;
  vibrateShort(options?: { type?: 'heavy' | 'medium' | 'light' }): void;
  setNavigationBarTitle(options: { title: string }): void;
  showShareMenu(options: {
    withShareTicket?: boolean;
    menus?: Array<'shareAppMessage' | 'shareTimeline'>;
    success?: () => void;
    fail?: (err: any) => void;
  }): void;
  getUpdateManager?(): WechatMiniprogram.UpdateManager;
};
