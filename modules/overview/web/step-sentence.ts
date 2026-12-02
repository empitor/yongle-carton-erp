import type { BusinessSlotTypes } from '../../core/web/index';

/** “下一步”卡片里的一句话：为什么是这一步。按钮在详情头部。 */
export function stepSentence(step: BusinessSlotTypes['RecordStep']): string {
  switch (step.kind) {
    case 'confirm':
      return '订单还待确认，确认后才能安排生产和送货。';
    case 'delivery':
      return (step.detail || '有库存可发') + '，可以安排送货。';
    case 'schedule':
      return step.title.replace(/^安排生产 · /, '') + (step.detail ? '：' + step.detail : '') + '，要安排生产。';
    case 'purchase':
      return (step.detail || '') + '，先安排订料。';
    case 'complete':
      return step.title.replace(/^登记完工 /, '生产任务 ') + (step.detail ? '：' + step.detail : '') + '，做完后登记完工。';
    case 'confirm_delivery':
      return step.title + '，导出送货单时出库。';
    case 'export':
      return '还没把订货单发给供应商；导出订货单后自动变成待到货。';
    case 'arrival':
      return '供应商送货到了，按送货单登记实到数量，确认后直接入库；没到齐的继续待到货。';
    default:
      return step.title;
  }
}
