const path = require('path');
const express = require('express');
const { Pool } = require('pg');
const router = require('./iparty');
const aiRouter = require('./ai');

const app = express();
const db = new Pool({
  connectionString: process.env.DATABASE_URL
});
const port = Number(process.env.PORT || 8080);

app.disable('x-powered-by');
app.use(express.json());
app.use('/api', router);
app.use(aiRouter);

app.get('/healthz', async (_req, res) => {
  try {
    await db.query('SELECT 1');
    return res.status(200).json({ status: 'ok', database: 'ok' });
  } catch {
    return res.status(503).json({ status: 'unhealthy', database: 'unavailable' });
  }
});

app.use(express.static(path.join(__dirname)));
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index50.html'));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
});

app.listen(port, '0.0.0.0', () => {
  console.log(`iPARTY server listening on port ${port}`);
});
