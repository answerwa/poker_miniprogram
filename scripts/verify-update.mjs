/**
 * 端到端模拟微信更新环境，验证 app.ts 实际使用的默认调用路径。
 * 运行：node scripts/verify-update.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.cwd());
const MINIPROGRAM_DIR = path.join(ROOT, 'miniprogram');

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
    return nextResolve(specifier);
  },
});

const { setupAppUpdate } = await import(
  pathToFileURL(path.join(MINIPROGRAM_DIR, 'utils/update.ts')).href
);

// ---- 模拟微信 UpdateManager ----
class FakeUpdateManager {
  listeners = {};
  applyCount = 0;
  onCheckForUpdate(fn) { this.listeners.check = fn; }
  onUpdateReady(fn) { this.listeners.ready = fn; }
  onUpdateFailed(fn) { this.listeners.failed = fn; }
  applyUpdate() { this.applyCount += 1; console.log('  -> 微信执行 applyUpdate()，小程序重启到新版本'); }
  // 模拟微信行为
  emitCheck(hasUpdate) { console.log(`[微信] 检查更新完成，hasUpdate=${hasUpdate}`); this.listeners.check?.({ hasUpdate }); }
  emitReady() { console.log('[微信] 新版本下载完成，触发 onUpdateReady'); this.listeners.ready?.(); }
  emitFailed() { console.log('[微信] 新版本下载失败，触发 onUpdateFailed'); this.listeners.failed?.(); }
}

const manager = new FakeUpdateManager();
let modal = null;
let toast = null;

globalThis.wx = {
  getUpdateManager: () => manager,
  showModal: (opts) => { modal = opts; console.log(`[弹窗] ${opts.title} / ${opts.content}`); },
  showToast: (opts) => { toast = opts; console.log(`[提示] ${opts.title}`); },
};

console.log('=== 场景 1：正常更新流程（默认调用路径，与 app.ts 一致）===');
setupAppUpdate();
assert.equal(typeof manager.listeners.check, 'function', '应注册 onCheckForUpdate');
assert.equal(typeof manager.listeners.ready, 'function', '应注册 onUpdateReady');
assert.equal(typeof manager.listeners.failed, 'function', '应注册 onUpdateFailed');
console.log('  [OK] 三个回调均已注册');

manager.emitCheck(true);
assert.equal(manager.applyCount, 0, '仅检查到更新时不应重启');
assert.equal(modal, null, '仅检查到更新时不应弹窗');
console.log('  [OK] 检查到更新时未弹窗、未重启（符合官方机制：下载完成才提示）');

manager.emitReady();
assert.ok(modal, '下载完成后应弹窗');
assert.equal(modal.title, '发现新版本');
assert.equal(modal.confirmText, '立即重启');
assert.equal(modal.cancelText, '稍后再说');
assert.equal(manager.applyCount, 0, '弹窗后未确认不应重启');
console.log('  [OK] 下载完成后弹窗，未确认前不重启');

console.log('  [用户] 点击「稍后再说」');
modal.success({ confirm: false, cancel: true });
assert.equal(manager.applyCount, 0, '取消不应重启');
console.log('  [OK] 取消后未重启');

manager.emitReady();
console.log('  [用户] 点击「立即重启」');
modal.success({ confirm: true, cancel: false });
assert.equal(manager.applyCount, 1, '确认应重启一次');
console.log('  [OK] 确认后调用 applyUpdate 一次');

manager.emitFailed();
assert.ok(toast && toast.title.includes('失败'), '下载失败应提示');
console.log('  [OK] 下载失败给出轻提示');

console.log('\n=== 场景 2：低版本基础库无 getUpdateManager ===');
globalThis.wx = {};
let threw = false;
try { setupAppUpdate(); } catch (e) { threw = true; }
assert.equal(threw, false, '低版本应静默跳过，不抛错');
console.log('  [OK] 无 getUpdateManager 时静默跳过，不报错');

console.log('\n全部通过：默认调用路径的更新逻辑完整可用。');
