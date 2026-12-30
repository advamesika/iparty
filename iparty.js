const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const express = require('express');
const { Pool } = require('pg');

const router = express.Router();
const db = new Pool({
  connectionString: process.env.DATABASE_URL
});
const jwtSecret = process.env.JWT_SECRET || 'change-this-jwt-secret';

const signJwt = payload => jwt.sign(payload, jwtSecret, { expiresIn: '7d' });

const requireAuth = (req, res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication is required');
  }
  try {
    req.user = jwt.verify(token, jwtSecret);
    return next();
  } catch {
    return sendError(res, 401, 'INVALID_TOKEN', 'Authentication token is invalid');
  }
};

const requireEventOwner = async (req, res, next) => {
  const { rows } = await db.query(
    'SELECT id FROM events WHERE id = $1 AND owner_id = $2',
    [req.params.eventId, req.user.id]
  );
  if (!rows[0]) {
    return sendError(res, 404, 'EVENT_NOT_FOUND', 'Event not found or unavailable');
  }
  return next();
};

const sendError = (res, status, code, message, details = {}) => {
  return res.status(status).json({
    error: { code, message, details }
  });
};

// POST /auth/register
router.post('/auth/register', async (req, res) => {
  const { full_name, email, password } = req.body;
  if (!full_name || !email || !password || password.length < 8) {

    return sendError(res, 400, 'INVALID_INPUT', 'Please provide a valid name, email, and password (min 8 characters)');
  }

  const exists = await db.query('SELECT id FROM users WHERE email = $1', [email]);
  if (exists.rowCount > 0) {

    return sendError(res, 409, 'EMAIL_EXISTS', 'Email address is already registered');
  }

  const hash = await bcrypt.hash(password, 10);
  const { rows } = await db.query(
    `INSERT INTO users (full_name, email, password_hash, role)
     VALUES ($1, $2, $3, 'producer') RETURNING id, full_name, email, role`,
    [full_name, email, hash]
  );

  const access_token = signJwt({ id: rows[0].id, role: rows[0].role });
  return res.status(201).json({ user: rows[0], access_token });
});

// POST /auth/login
router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
  const user = rows[0];

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {

    return sendError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const access_token = signJwt({ id: user.id, role: user.role });
  return res.json({
    user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role },
    access_token
  });
});

// POST /auth/demo
router.post('/auth/demo', (req, res) => {

  const demoUser = { id: 'demo-user', full_name: 'Demo User', role: 'producer' };
  const access_token = signJwt({ ...demoUser, mode: 'demo' });
  return res.json({ mode: 'demo', user: demoUser, access_token });
});

// GET /auth/me
router.get('/auth/me', requireAuth, async (req, res) => {
  const { rows } = await db.query(
    'SELECT id, full_name, email, role, created_at FROM users WHERE id = $1',
    [req.user.id]
  );
  return res.json(rows[0]);
});

// POST /events
router.post('/events', requireAuth, async (req, res) => {
  const { title, region, event_date, location_text, total_budget, ticket_price } = req.body;
  if (!title || total_budget < 0 || ticket_price < 0) {

    return sendError(res, 400, 'INVALID_EVENT_DATA', 'Invalid event data or budget values');
  }

  const share_code = `ip-${crypto.randomBytes(4).toString('hex')}`;
  const { rows } = await db.query(
    `INSERT INTO events (share_code, owner_id, title, region, event_date, location_text, total_budget, ticket_price, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'draft')
     RETURNING id, share_code, status, total_budget`,
    [share_code, req.user.id, title, region, event_date, location_text, total_budget, ticket_price]
  );

  return res.status(201).json({
    ...rows[0],
    share_url: `https://iparty-atuda.netlify.app/?event=${rows[0].share_code}`
  });
});

// GET /public/events/:shareCode
router.get('/public/events/:shareCode', async (req, res) => {
  const { rows } = await db.query(
    `SELECT share_code, title, region, event_date, location_text, ticket_price, status
     FROM events WHERE share_code = $1 AND status = 'published'`,
    [req.params.shareCode]
  );
  if (!rows[0]) {

    return sendError(res, 404, 'EVENT_NOT_FOUND', 'Event not found or unavailable');
  }
  return res.json(rows[0]);
});

// GET /vendors?region=north&maxPrice=5000&category=dj
router.get('/vendors', async (req, res) => {
  const { region, maxPrice, category } = req.query;
  const conditions = ['is_active = true'];
  const values = [];

  if (region && region !== 'all') {
    values.push(region);
    conditions.push(`(region = $${values.length} OR region = 'all')`);
  }
  if (maxPrice) {
    values.push(Number(maxPrice));
    conditions.push(`base_price <= $${values.length}`);
  }
  if (category) {
    values.push(category);
    conditions.push(`category = $${values.length}`);
  }

  const sql = `SELECT * FROM vendors WHERE ${conditions.join(' AND ')} ORDER BY rating DESC`;
  const { rows } = await db.query(sql, values);
  return res.json({ items: rows });
});

// PATCH /events/:eventId/vendors/:id
router.patch('/events/:eventId/vendors/:id', requireAuth, requireEventOwner, async (req, res) => {
  const { status } = req.body;
  const { rows } = await db.query(
    `UPDATE event_vendors SET status = $1 WHERE id = $2 AND event_id = $3 RETURNING *`,
    [status, req.params.id, req.params.eventId]
  );
  if (!rows[0]) {

    return sendError(res, 404, 'VENDOR_LINK_NOT_FOUND', 'Vendor link not found for this event');
  }
  return res.json(rows[0]);
});


// POST /public/events/:shareCode/tickets (with DB Transaction)
router.post('/public/events/:shareCode/tickets', async (req, res) => {
  const { buyer_name, buyer_email } = req.body;
  if (!buyer_name || !buyer_email?.includes('@')) {

    return sendError(res, 400, 'INVALID_BUYER', 'Please provide a valid buyer name and email');
  }

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const { rows: eventRows } = await client.query(
      `SELECT id, ticket_price, status FROM events WHERE share_code = $1`,
      [req.params.shareCode]
    );
    const event = eventRows[0];

    if (!event) return sendError(res, 404, 'EVENT_NOT_FOUND', 'Event not found');
    if (event.status !== 'published') {

      return sendError(res, 409, 'EVENT_CLOSED', 'Ticket sales for this event are closed');
    }

    const qr_code = `QR-IP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const { rows: ticketRows } = await client.query(
      `INSERT INTO tickets (event_id, buyer_name, buyer_email, qr_code, price_paid, payment_status)
       VALUES ($1, $2, $3, $4, $5, 'paid') RETURNING id AS ticket_id, qr_code, price_paid, payment_status`,
      [event.id, buyer_name, buyer_email, qr_code, event.ticket_price]
    );

    await client.query(
      `INSERT INTO transactions (event_id, type, category, amount, description)
       VALUES ($1, 'income', 'ticket_sale', $2, $3)`,

      [event.id, event.ticket_price, `Ticket purchase - ${buyer_name}`]
    );

    await client.query('COMMIT');
    return res.status(201).json(ticketRows[0]);
  } catch (err) {
    await client.query('ROLLBACK');

    return sendError(res, 500, 'TICKET_ERROR', 'Failed to issue ticket');
  } finally {
    client.release();
  }
});

// GET /events/:eventId/dashboard
router.get('/events/:eventId/dashboard', requireAuth, requireEventOwner, async (req, res) => {
  const { eventId } = req.params;
  const { rows } = await db.query(
    `SELECT
       e.total_budget,
       (SELECT COUNT(*)::int FROM tickets WHERE event_id = e.id AND payment_status = 'paid') AS tickets_sold,
       (SELECT COALESCE(SUM(amount), 0)::float FROM transactions WHERE event_id = e.id AND type = 'income') AS ticket_revenue,
       (SELECT COALESCE(SUM(amount), 0)::float FROM transactions WHERE event_id = e.id AND type = 'expense') AS total_expenses,
       (SELECT COUNT(*)::int FROM event_vendors WHERE event_id = e.id AND status != 'cancelled') AS vendors_count
     FROM events e WHERE e.id = $1`,
    [eventId]
  );

  const data = rows[0];
  return res.json({
    ...data,
    remaining_budget: data.total_budget - data.total_expenses,
    net_balance: data.ticket_revenue - data.total_expenses
  });
});

module.exports = router;
