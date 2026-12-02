// 使用说明页的读取（接口表 modules/system/shared/guide-api.ts）
import type { GuideApi } from '../shared/index';
import { call } from '../../core/web/index';

const guide = call<GuideApi>();

/** 读整份使用手册（GET /api/guide） */
export const readGuide = () => guide('GET /guide');
