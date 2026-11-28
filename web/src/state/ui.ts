import { create } from 'zustand'
import { BRAND } from '../lib/brand'

export interface ToastItem { id: number; text: string; action?: { label: string; run: () => void } }

interface UiState {
  palette: boolean; method: boolean; drawer: boolean; collapsed: boolean
  toasts: ToastItem[]
  setPalette: (v: boolean) => void
  setMethod: (v: boolean) => void
  setDrawer: (v: boolean) => void
  toggleRail: () => void
  toast: (text: string, action?: ToastItem['action']) => void
  dismiss: (id: number) => void
}

const RAIL = `${BRAND.storage}-rail`
function initialCollapsed(): boolean {
  try { const s = localStorage.getItem(RAIL); if (s) return s === '1' } catch { /* storage unavailable */ }
  return window.innerWidth < 1280
}

let nextId = 1
export const useUi = create<UiState>((set, get) => ({
  palette: false, method: false, drawer: false, collapsed: initialCollapsed(), toasts: [],
  setPalette: (palette) => set({ palette }),
  setMethod: (method) => set({ method }),
  setDrawer: (drawer) => set({ drawer }),
  toggleRail: () => {
    const collapsed = !get().collapsed
    try { localStorage.setItem(RAIL, collapsed ? '1' : '0') } catch { /* ignore */ }
    set({ collapsed })
  },
  toast: (text, action) => {
    const id = nextId++
    set({ toasts: [...get().toasts.slice(-2), { id, text, action }] })
    setTimeout(() => get().dismiss(id), action ? 6000 : 3500)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}))
