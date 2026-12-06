/** 订单列表的范围：全部（current）、待处理（pending）、历史（history） */
export const orderViews = ['current', 'pending', 'history'] as const;
export type OrderView = (typeof orderViews)[number];
