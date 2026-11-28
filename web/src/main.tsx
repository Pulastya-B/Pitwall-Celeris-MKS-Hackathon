import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/bricolage-grotesque/opsz.css'
import 'driver.js/dist/driver.css'
import './lib/theme'   // sets data-theme before first paint
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
