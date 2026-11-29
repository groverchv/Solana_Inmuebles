import express from 'express';
import { config } from './config.js';
import { inmueblesRouter } from './routes/inmuebles.js';
import { contratosRouter } from './routes/contratos.js';
import { pagosRouter } from './routes/pagos.js';
import { consultaRouter } from './routes/consulta.js';
import { walletsRouter } from './routes/wallets.js';
import { startOutboxWorker } from './workers/outbox.js';
import { rampRouter } from './routes/ramp.js';

const app = express();
app.use(express.json({ limit: '2mb' }));

// CORS abierto para la demo (en prod: restringir origenes)
app.use((_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (_req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use((req, _res, next) => {
  console.log(`${req.method} ${req.path}`);
  next();
});

app.use('/api', consultaRouter);
app.use('/api', inmueblesRouter);
app.use('/api', contratosRouter);
app.use('/api', pagosRouter);
app.use('/api', walletsRouter);
app.use('/api', rampRouter);

app.use((err: any, _req: any, res: any, _next: any) => {
  console.error('error no manejado:', err);
  res.status(500).json({ error: err.message ?? 'error interno' });
});

app.listen(config.port, () => {
  console.log(`solana-gateway escuchando en :${config.port}`);
  console.log(`cluster: ${config.solanaRpcUrl}`);
  startOutboxWorker();
});
