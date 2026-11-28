import { driver } from 'driver.js'
import type { TourStep } from '../data/types'

const ROUTES: Record<string, string> = {
  overview: '/', 'data-health': '/data-health', 'demand-explorer': '/demand-explorer', 'forecast-xray': '/xray',
  actions: '/actions', 'what-if': '/what-if',
}

/** Guided tour: each step opens its page, waits for the element, then highlights it. */
export function startTour(steps: TourStep[], navigate: (to: string) => void) {
  let i = 0
  const show = () => {
    const st = steps[i]
    navigate(ROUTES[st.page] ?? '/')
    const tryHighlight = (n = 0) => {
      const el = document.getElementById(st.target)
      if (!el && n < 30) return setTimeout(() => tryHighlight(n + 1), 100)
      const d = driver({
        showProgress: false, allowClose: true, popoverClass: 'app-tour', overlayColor: '#050b14', overlayOpacity: 0.6, stagePadding: 8, stageRadius: 12,
        nextBtnText: i === steps.length - 1 ? 'Finish' : 'Next', doneBtnText: i === steps.length - 1 ? 'Finish' : 'Next', prevBtnText: 'Back',
        steps: [{ element: el ?? undefined, popover: { title: `${i + 1}/${steps.length} · ${st.title}`, description: st.text,
          showButtons: ['next', 'previous', 'close'],
          onNextClick: () => { d.destroy(); if (i < steps.length - 1) { i++; show() } },
          onPrevClick: () => { d.destroy(); if (i > 0) { i--; show() } } } }],
      })
      el?.scrollIntoView({ block: 'center' })
      d.drive()
    }
    setTimeout(() => tryHighlight(), 250)
  }
  show()
}
