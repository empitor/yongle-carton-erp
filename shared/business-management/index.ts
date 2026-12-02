import { assembleDeletionBusiness } from './assembly.js';

// 登记由入口显式调用，避免生产构建裁掉内部文件的加载副作用。
assembleDeletionBusiness();
