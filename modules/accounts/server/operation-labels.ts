import { registries } from '../../core/server/index.js';

registries.operationLabels.register('账号', {
  actions: [
    ['POST', /^\/auth\/(login|setup)$/, '登录'],
    ['POST', /^\/auth\/logout$/, '退出登录'],
    ['POST', /^\/auth\/password$/, '改密码'],
    ['POST', /^\/auth\/super-admin\/enter$/, '进入超级管理员模式'],
    ['POST', /^\/auth\/super-admin\/exit$/, '退出超级管理员模式'],
    ['POST', /^\/auth\/apply$/, '申请账号'],
    ['POST', /^\/auth\/forgot$/, '忘记密码'],
    ['POST', /^\/auth\/users\/[^/]+\/password$/, '给账号换临时密码'],
    ['POST', /^\/auth\/requests\/[^/]+\/approve$/, '批准账号申请'],
    ['POST', /^\/auth\/requests\/[^/]+\/reject$/, '拒绝账号申请'],
  ],
  resources: [['/auth/users', '账号'], ['/auth/requests', '账号申请'], ['/auth', '登录状态']],
});
