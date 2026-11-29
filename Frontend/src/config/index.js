// Configuración centralizada de variables de entorno
const isLocal = typeof window !== 'undefined' && 
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

export const API_BASE_URL = import.meta.env.VITE_API_URL || 
  (isLocal ? 'http://localhost:8000/api' : '/api');

// Gateway Solana — en producción va por el proxy same-origin de nginx (/gateway/ → :4000/api/),
// lo que evita mixed-content HTTPS y CORS. En dev se habla directo al gateway local.
export const GATEWAY_URL = import.meta.env.VITE_SOLANA_GATEWAY_URL ||
  (isLocal ? 'http://localhost:4000/api' : '/gateway');
