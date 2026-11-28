import * as echarts from 'echarts/core'
import { BarChart, LineChart, ScatterChart, HeatmapChart, TreemapChart, CustomChart, PieChart } from 'echarts/charts'
import {
  GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, MarkLineComponent, MarkAreaComponent, MarkPointComponent,
  VisualMapComponent, GraphicComponent, AxisPointerComponent, TitleComponent,
} from 'echarts/components'
import { LabelLayout, UniversalTransition } from 'echarts/features'
import { CanvasRenderer } from 'echarts/renderers'
import { readTokens, type Mode, type Tokens } from './theme'

echarts.use([
  BarChart, LineChart, ScatterChart, HeatmapChart, TreemapChart, CustomChart, PieChart,
  GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, MarkLineComponent, MarkAreaComponent, MarkPointComponent,
  VisualMapComponent, GraphicComponent, AxisPointerComponent, TitleComponent, LabelLayout, UniversalTransition, CanvasRenderer,
])

export { echarts }
export const FONT = "'Geist Variable', ui-sans-serif, system-ui, sans-serif"

function build(t: Tokens) {
  const label = { color: t.ink3, fontSize: 11, fontFamily: FONT }
  const axis = {
    axisTick: { show: false },
    axisLabel: label,
    nameTextStyle: { color: t.ink3, fontSize: 11, fontFamily: FONT },
  }
  return {
    color: t.cat,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: FONT, color: t.ink2 },
    animationDuration: 700, animationEasing: 'cubicOut', animationDurationUpdate: 350,
    categoryAxis: { ...axis, axisLine: { show: true, lineStyle: { color: t.line2 } }, splitLine: { show: false } },
    valueAxis: { ...axis, axisLine: { show: false }, splitLine: { show: true, lineStyle: { color: t.line } } },
    logAxis: { ...axis, axisLine: { show: false }, splitLine: { show: true, lineStyle: { color: t.line } } },
    timeAxis: { ...axis, axisLine: { show: true, lineStyle: { color: t.line2 } }, splitLine: { show: true, lineStyle: { color: t.line } } },
    legend: {
      icon: 'roundRect', itemWidth: 10, itemHeight: 10, itemGap: 18, inactiveColor: t.line2,
      textStyle: { color: t.ink2, fontSize: 12, fontFamily: FONT },
    },
    tooltip: {
      backgroundColor: t.panel, borderColor: t.line2, borderWidth: 1, padding: [10, 12], confine: true, transitionDuration: 0.12,
      textStyle: { color: t.ink, fontSize: 12.5, fontFamily: FONT },
      extraCssText: 'border-radius:10px;box-shadow:0 16px 40px -12px rgba(0,0,0,.35);',
    },
    axisPointer: {
      lineStyle: { color: t.ink3, type: 'dashed', width: 1 }, crossStyle: { color: t.ink3 },
      shadowStyle: { color: t.brandSoft },
      label: { backgroundColor: t.ink, color: t.panel, fontFamily: FONT, fontSize: 11 },
    },
    dataZoom: {
      backgroundColor: 'transparent', borderColor: t.line, fillerColor: t.brandSoft, handleSize: '100%',
      handleStyle: { color: t.panel, borderColor: t.brand, borderWidth: 1.5 }, moveHandleStyle: { color: t.brand, opacity: 0.35 },
      textStyle: { color: t.ink3, fontFamily: FONT }, brushSelect: false,
      dataBackground: { lineStyle: { color: t.line2 }, areaStyle: { color: t.sunken } },
      selectedDataBackground: { lineStyle: { color: t.brand }, areaStyle: { color: t.brandSoft } },
    },
    markLine: { label: { color: t.ink3, fontFamily: FONT, fontSize: 11 }, lineStyle: { color: t.line2 } },
    markArea: { label: { color: t.ink3, fontFamily: FONT, fontSize: 11 } },
    visualMap: { textStyle: { color: t.ink3, fontFamily: FONT } },
    line: { symbol: 'circle', symbolSize: 6, smooth: false, lineStyle: { width: 2 } },
  }
}

const registered = new Set<Mode>()
/** Registers the chart theme for a mode (lazily, because tokens come from CSS variables that must already match the mode). */
export function ensureTheme(mode: Mode): string {
  const name = `chart-${mode}`
  if (!registered.has(mode)) { echarts.registerTheme(name, build(readTokens(mode))); registered.add(mode) }
  return name
}
