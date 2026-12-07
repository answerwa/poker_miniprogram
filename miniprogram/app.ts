import { initStorage } from './utils/storage';
import { setupAppUpdate } from './utils/update';

App({
  onLaunch() {
    initStorage();
    setupAppUpdate();
  },
});
