import {createRoot} from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './style.css'
import './theme'
import App from './App'

// No StrictMode: its double-mounted effects would start a terminal task twice.
createRoot(document.getElementById('root')!).render(<App/>)
