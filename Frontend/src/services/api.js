import axios from 'axios';
import { API_BASE_URL } from '../config';

// ─── Instancia central de Axios ─────────────────────────────
const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// ─── Caché en memoria para GETs — navegación instantánea al volver atrás ───
// Reglas conservadoras: solo catálogos y listados. Cualquier mutación (POST/PUT/
// PATCH/DELETE) invalida todo el caché, así los datos nunca quedan obsoletos
// tras una acción del usuario.
const apiCache = new Map();

const CACHE_RULES = [
  { pattern: /^\/inmuebles\/tipos\//, ttl: 10 * 60 * 1000 },   // catálogo casi estático
  { pattern: /^\/inmuebles\/ciudades\//, ttl: 10 * 60 * 1000 },
  { pattern: /^\/inmuebles\/lista\//, ttl: 60 * 1000 },        // marketplace + detalle
  { pattern: /^\/inmuebles\/dashboard-stats\//, ttl: 30 * 1000 },
  { pattern: /./, ttl: 30 * 1000 },                             // resto de GETs: 30s
];

// Endpoints que NUNCA deben cachearse (tiempo real o sensibles)
const CACHE_DENYLIST = /token|health|sse|stream|notificaciones\/no-leidas/;

const cacheKeyOf = (config) => `${config.url}::${JSON.stringify(config.params || {})}`;

// ─── Interceptor de Request: inyecta token JWT y arregla FormData ───
api.interceptors.request.use(
  (config) => {
    // Si la data es FormData, eliminar el header explícito para que el navegador ponga su boundary
    if (config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }

    const token = localStorage.getItem('access_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    if (config.method === 'get' && !CACHE_DENYLIST.test(config.url || '')) {
      const rule = CACHE_RULES.find((r) => r.pattern.test(config.url || ''));
      if (rule) {
        const key = cacheKeyOf(config);
        const hit = apiCache.get(key);
        if (hit && Date.now() - hit.time < rule.ttl) {
          // Servir desde caché sin tocar la red
          config.adapter = () => Promise.resolve({
            data: hit.data,
            status: 200,
            statusText: 'OK (cache)',
            headers: {},
            config,
            request: {},
          });
        } else {
          config._cacheKey = key;
        }
      }
    } else if (config.method) {
      // Mutación → invalidar todo el caché de lectura
      apiCache.clear();
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ─── Interceptor de Response: refresca token si expira ──────
api.interceptors.response.use(
  (response) => {
    if (response.config?._cacheKey) {
      apiCache.set(response.config._cacheKey, { time: Date.now(), data: response.data });
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;
      const refreshToken = localStorage.getItem('refresh_token');

      if (refreshToken) {
        try {
          const { data } = await axios.post(`${API_BASE_URL}/token/refresh/`, {
            refresh: refreshToken,
          });
          localStorage.setItem('access_token', data.access);
          originalRequest.headers.Authorization = `Bearer ${data.access}`;
          return api(originalRequest);
        } catch (refreshError) {
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          window.location.href = '/login';
          return Promise.reject(refreshError);
        }
      }
    }

    return Promise.reject(error);
  }
);

export default api;
