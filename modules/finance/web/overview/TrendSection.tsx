import { yuan, DataTable, col, mon } from '../../../core/web/index';
import { fieldRegistry } from '../../../core/shared/index';
import { FinSection } from '../layout';
import { FIN_TABLE } from '../table';
import { useFinRead, type FinData } from '../fin-api';

/** 一个月的经营数 */
type Month = FinData<'GET /finance/monthly-report/trend'>[number];
const sign = (v: number) => (v < 0 ? 'fin-negative' : undefined);

/** 最近 12 个月的理论、实际盈亏，默认收起；点一行切到那个月。 */
export default function TrendSection({
  period,
  onPick,
}: {
  period: string;
  onPick: (period: string) => void;
}) {
  const { data } = useFinRead(['GET /finance/monthly-report/trend', { query: { period, months: 12 } }]);
  return (
    <FinSection title="最近 12 个月" note="点一行切到那个月" collapsed>
      <DataTable
        className={FIN_TABLE}
        label="最近 12 个月经营趋势"
        rows={data ?? []}
        rowKey={(r) => r.period}
        onRow={(r) => onPick(r.period)}
        selected={period}
        cols={[
          col('period', '月份'),
          // 和经营明细的详情面板同屏：1280 宽打开详情时收送货、到货两列，盈亏和实收实付一直显示
          { ...mon('theoreticalIncome', fieldRegistry.unitLabel('送货', '元')), priority: 'mid' },
          { ...mon('theoreticalExpense', fieldRegistry.unitLabel('到货', '元')), priority: 'mid' },
          col('theoreticalProfit', fieldRegistry.unitLabel('理论盈亏', '元'), {
            money: true,
            render: (r: Month) => <span className={sign(r.theoreticalProfit)}>{yuan(r.theoreticalProfit)}</span>,
          }),
          mon('actualIncome', fieldRegistry.unitLabel('实收', '元')),
          mon('actualExpense', fieldRegistry.unitLabel('实付', '元')),
          col('actualProfit', fieldRegistry.unitLabel('实际盈亏', '元'), {
            money: true,
            render: (r: Month) => <span className={sign(r.actualProfit)}>{yuan(r.actualProfit)}</span>,
          }),
        ]}
      />
    </FinSection>
  );
}
