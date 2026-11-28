import ReactEChartsCore from 'echarts-for-react/lib/core'
import type { EChartsOption } from 'echarts'
import { echarts, ensureTheme } from '../lib/echarts'
import { useTheme } from '../lib/theme'

/** Themed chart. Tooltips, axes, legends and zoom handles are styled by the registered theme (lib/echarts.ts). */
export function EChart({ option, height = 320, onClick, label }: {
  option: EChartsOption; height?: number; onClick?: (p: any) => void; label?: string
}) {
  const mode = useTheme((s) => s.mode)
  return (
    <div role="img" aria-label={label ?? 'Chart'} style={{ height }}>
      <ReactEChartsCore echarts={echarts} option={option} theme={ensureTheme(mode)} style={{ height }} notMerge lazyUpdate
        opts={{ renderer: 'canvas' }} onEvents={onClick ? { click: onClick } : undefined} />
    </div>
  )
}
