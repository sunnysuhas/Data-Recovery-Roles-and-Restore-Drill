const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const { openDatabase } = require('./db');
const { can, getPermissionRule, formatPhoneForRole } = require('./authz');

function createApp(options = {}) {
  const db = options.db || openDatabase(options.dbPath);
  const app = express();

  app.use(express.json());
  app.use(cookieParser());
  app.use(express.static(path.join(__dirname, '..', 'public')));

  function logActivity(userId, action, bookingId, details) {
    db.prepare(
      `INSERT INTO activity_logs (user_id, action, booking_id, details, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    ).run(userId, action, bookingId ?? null, details ?? null);
  }

  function requireAuth(req, res, next) {
    const sessionId = req.cookies && req.cookies.session_id;
    if (!sessionId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const row = db
      .prepare(
        `SELECT s.id AS session_id, s.expires_at, u.id, u.username, u.role
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?`
      )
      .get(sessionId);

    if (!row) {
      return res.status(401).json({ error: 'Invalid session' });
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
      return res.status(401).json({ error: 'Session expired' });
    }

    req.user = {
      id: row.id,
      username: row.username,
      role: row.role,
    };
    req.sessionId = row.session_id;
    next();
  }

  function requirePermission(action) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!can(req.user.role, action)) {
        return res.status(403).json({
          error: `Forbidden: role '${req.user.role}' cannot perform '${action}'`,
        });
      }
      next();
    };
  }

  // --- Authentication ---
  app.post('/api/login', (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const user = db
      .prepare('SELECT id, username, password_hash, role FROM users WHERE username = ?')
      .get(String(username).trim());

    if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(
      sessionId,
      user.id,
      expiresAt
    );

    res.cookie('session_id', sessionId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });

    logActivity(user.id, 'USER_LOGIN', null, `User ${user.username} (${user.role}) logged in`);

    res.json({
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
      },
    });
  });

  app.post('/api/logout', (req, res) => {
    const sessionId = req.cookies && req.cookies.session_id;
    if (sessionId) {
      const session = db.prepare('SELECT user_id FROM sessions WHERE id = ?').get(sessionId);
      if (session) {
        logActivity(session.user_id, 'USER_LOGOUT', null, 'User logged out');
      }
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    }
    res.clearCookie('session_id', { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // --- Slots ---
  app.get('/api/slots', requireAuth, requirePermission('see_free_slots'), (req, res) => {
    const baseDate = new Date();
    baseDate.setDate(baseDate.getDate() + 1);
    const yyyyMmDd = baseDate.toISOString().slice(0, 10);
    const defaultSlots = [
      `${yyyyMmDd}T09:00:00Z`,
      `${yyyyMmDd}T11:00:00Z`,
      `${yyyyMmDd}T14:00:00Z`,
      `${yyyyMmDd}T16:00:00Z`,
    ];
    const booked = db
      .prepare('SELECT slot_time FROM bookings WHERE archived = 0')
      .all()
      .map((r) => r.slot_time);

    const freeSlots = defaultSlots.filter((s) => !booked.includes(s));
    res.json({ slots: freeSlots });
  });

  // --- Bookings ---
  app.get('/api/bookings', requireAuth, (req, res) => {
    const showArchived = req.query.archived === '1' || req.query.archived === 'true';

    if (showArchived && !can(req.user.role, 'restore_booking')) {
      return res.status(403).json({
        error: `Forbidden: role '${req.user.role}' cannot view archived bookings`,
      });
    }

    const archivedFlag = showArchived ? 1 : 0;
    let rows;
    if (req.user.role === 'customer') {
      rows = db
        .prepare(
          'SELECT * FROM bookings WHERE archived = ? AND user_id = ? ORDER BY id DESC'
        )
        .all(archivedFlag, req.user.id);
    } else {
      rows = db
        .prepare('SELECT * FROM bookings WHERE archived = ? ORDER BY id DESC')
        .all(archivedFlag);
    }

    const bookings = rows.map((b) => ({
      ...b,
      phone: formatPhoneForRole(req.user.role, req.user.id, b),
    }));

    res.json({ bookings });
  });

  app.post('/api/bookings', requireAuth, requirePermission('book_slot'), (req, res) => {
    const { customer_name, phone, service, slot_time, price, user_id } = req.body || {};
    if (!customer_name || !phone || !service || !slot_time) {
      return res.status(400).json({
        error: 'customer_name, phone, service, and slot_time are required',
      });
    }

    const rule = getPermissionRule(req.user.role, 'book_slot');
    let ownerUserId = req.user.id;
    if (rule === 'own') {
      if (user_id !== undefined && Number(user_id) !== req.user.id) {
        return res.status(403).json({
          error: 'Forbidden: customers can only book slots for themselves',
        });
      }
      ownerUserId = req.user.id;
    } else if (user_id !== undefined) {
      ownerUserId = Number(user_id);
    }

    const numericPrice = price !== undefined && can(req.user.role, 'change_price') ? Number(price) : 50.0;

    const info = db
      .prepare(
        `INSERT INTO bookings (user_id, customer_name, phone, service, slot_time, price)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        ownerUserId,
        String(customer_name).trim(),
        String(phone).trim(),
        String(service).trim(),
        String(slot_time).trim(),
        numericPrice
      );

    const created = db.prepare('SELECT * FROM bookings WHERE id = ?').get(info.lastInsertRowid);
    logActivity(
      req.user.id,
      'BOOKING_CREATED',
      created.id,
      `Created booking for ${created.customer_name} at ${created.slot_time}`
    );

    res.status(201).json({
      booking: {
        ...created,
        phone: formatPhoneForRole(req.user.role, req.user.id, created),
      },
    });
  });

  // Soft delete (archive)
  app.post('/api/bookings/:id/archive', requireAuth, requirePermission('cancel_booking'), (req, res) => {
    const bookingId = Number(req.params.id);
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    if (booking.archived === 1) {
      return res.status(400).json({ error: 'Booking is already archived' });
    }

    const rule = getPermissionRule(req.user.role, 'cancel_booking');
    const reason = req.body && req.body.reason ? String(req.body.reason).trim() : '';

    if (rule === 'own_6h') {
      if (booking.user_id !== req.user.id) {
        return res.status(403).json({
          error: 'Forbidden: customers can only archive their own bookings',
        });
      }
      const hoursUntilSlot = (new Date(booking.slot_time).getTime() - Date.now()) / (1000 * 60 * 60);
      if (Number.isNaN(hoursUntilSlot) || hoursUntilSlot < 6) {
        return res.status(403).json({
          error: 'Forbidden: customers can only cancel at least 6 hours before the slot',
        });
      }
    } else if (rule === 'any_with_reason') {
      if (!reason) {
        return res.status(400).json({
          error: 'A reason is required when desk or owner archives a booking',
        });
      }
    }

    db.prepare(
      `UPDATE bookings
       SET archived = 1, archived_at = datetime('now'), archive_reason = ?
       WHERE id = ?`
    ).run(reason || 'Cancelled by customer', bookingId);

    const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    logActivity(
      req.user.id,
      'BOOKING_ARCHIVED',
      bookingId,
      `Archived booking #${bookingId} (${booking.customer_name}): ${updated.archive_reason}`
    );

    res.json({ booking: updated });
  });

  // Restore archived booking
  app.post('/api/bookings/:id/restore', requireAuth, requirePermission('restore_booking'), (req, res) => {
    const bookingId = Number(req.params.id);
    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    if (booking.archived === 0) {
      return res.status(400).json({ error: 'Booking is not archived' });
    }

    db.prepare(
      `UPDATE bookings
       SET archived = 0, archived_at = NULL, archive_reason = NULL
       WHERE id = ?`
    ).run(bookingId);

    const restored = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    logActivity(
      req.user.id,
      'BOOKING_RESTORED',
      bookingId,
      `Restored booking #${bookingId} (${restored.customer_name})`
    );

    res.json({
      booking: {
        ...restored,
        phone: formatPhoneForRole(req.user.role, req.user.id, restored),
      },
    });
  });

  // Permanent delete is forbidden for ALL roles per roles.csv
  app.delete('/api/bookings/:id', requireAuth, requirePermission('delete_forever'), (req, res) => {
    res.status(403).json({ error: 'Permanent deletion is forbidden' });
  });

  // Change price (owner only per roles.csv)
  app.patch('/api/bookings/:id/price', requireAuth, requirePermission('change_price'), (req, res) => {
    const bookingId = Number(req.params.id);
    const newPrice = Number(req.body && req.body.price);
    if (Number.isNaN(newPrice) || newPrice < 0) {
      return res.status(400).json({ error: 'Valid non-negative price is required' });
    }

    const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    db.prepare('UPDATE bookings SET price = ? WHERE id = ?').run(newPrice, bookingId);
    const updated = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);

    logActivity(
      req.user.id,
      'BOOKING_PRICE_CHANGED',
      bookingId,
      `Changed price of booking #${bookingId} from ${booking.price} to ${newPrice}`
    );

    res.json({ booking: updated });
  });

  // Export month of bookings (owner only per roles.csv)
  app.get('/api/bookings/export', requireAuth, requirePermission('export_month'), (req, res) => {
    const rows = db.prepare('SELECT * FROM bookings ORDER BY id ASC').all();
    logActivity(req.user.id, 'BOOKINGS_EXPORTED', null, `Exported ${rows.length} bookings`);
    res.json({ count: rows.length, bookings: rows });
  });

  // --- Activity Log (owner only per roles.csv) ---
  app.get('/api/activity-logs', requireAuth, requirePermission('see_activity_log'), (req, res) => {
    const logs = db
      .prepare(
        `SELECT a.id, a.user_id, u.username, u.role, a.action, a.booking_id, a.details, a.created_at
         FROM activity_logs a
         JOIN users u ON u.id = a.user_id
         ORDER BY a.id DESC
         LIMIT 200`
      )
      .all();

    res.json({ logs });
  });

  // --- Staff Management (owner only per roles.csv) ---
  app.get('/api/staff', requireAuth, requirePermission('manage_staff'), (req, res) => {
    const staff = db
      .prepare("SELECT id, username, role, created_at FROM users WHERE role IN ('desk', 'owner') ORDER BY id ASC")
      .all();
    res.json({ staff });
  });

  app.post('/api/staff', requireAuth, requirePermission('manage_staff'), (req, res) => {
    const { username, password, role } = req.body || {};
    if (!username || !password || !['desk', 'owner'].includes(role)) {
      return res.status(400).json({ error: 'username, password, and role (desk or owner) are required' });
    }

    const passwordHash = bcrypt.hashSync(String(password), 10);
    try {
      const info = db
        .prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
        .run(String(username).trim(), passwordHash, role);

      logActivity(req.user.id, 'STAFF_ADDED', null, `Added ${role} user '${username}'`);
      res.status(201).json({
        user: { id: info.lastInsertRowid, username: String(username).trim(), role },
      });
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'Username already exists' });
      }
      throw err;
    }
  });

  app.delete('/api/staff/:id', requireAuth, requirePermission('manage_staff'), (req, res) => {
    const staffId = Number(req.params.id);
    if (staffId === req.user.id) {
      return res.status(400).json({ error: 'Cannot remove yourself' });
    }
    const target = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(staffId);
    if (!target) {
      return res.status(404).json({ error: 'Staff member not found' });
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(staffId);
    logActivity(req.user.id, 'STAFF_REMOVED', null, `Removed ${target.role} user '${target.username}'`);
    res.json({ ok: true });
  });

  return { app, db };
}

module.exports = { createApp };
