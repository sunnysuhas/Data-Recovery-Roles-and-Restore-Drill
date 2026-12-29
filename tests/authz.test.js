const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const bcrypt = require('bcryptjs');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');

async function loginAndGetCookie(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.strictEqual(res.status, 200, `Login failed for ${username}`);
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, `Missing set-cookie header for ${username}`);
  return setCookie.split(';')[0];
}

async function runTests() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'task6-authz-tests-'));
  const dbPath = path.join(tempDir, 'test.db');
  const db = openDatabase(dbPath);

  // Seed test users with temporary test-only passwords
  const testPass = 'test-pass-123';
  const hash = bcrypt.hashSync(testPass, 10);

  const insertUser = db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)');
  const c1Id = insertUser.run('cust_a', hash, 'customer').lastInsertRowid;
  const c2Id = insertUser.run('cust_b', hash, 'customer').lastInsertRowid;
  insertUser.run('desk_u', hash, 'desk');
  insertUser.run('owner_u', hash, 'owner');

  const futureSlot = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const insertBooking = db.prepare(
    'INSERT INTO bookings (user_id, customer_name, phone, service, slot_time, price, archived) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const custABookingId = insertBooking.run(c1Id, 'Customer A', '555-0001', 'Consult', futureSlot, 50, 0).lastInsertRowid;
  const custBBookingId = insertBooking.run(c2Id, 'Customer B', '555-0002', 'Consult', futureSlot, 60, 0).lastInsertRowid;
  const archivedBookingId = insertBooking.run(c1Id, 'Customer A', '555-0001', 'Old Consult', futureSlot, 50, 1).lastInsertRowid;

  const { app } = createApp({ db });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const custACookie = await loginAndGetCookie(baseUrl, 'cust_a', testPass);
    const deskCookie = await loginAndGetCookie(baseUrl, 'desk_u', testPass);

    const results = [];

    // Test 1: Customer attempts an owner-only operation (change price) -> 403
    {
      const before = db.prepare('SELECT price FROM bookings WHERE id = ?').get(custABookingId).price;
      const res = await fetch(`${baseUrl}/api/bookings/${custABookingId}/price`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: custACookie },
        body: JSON.stringify({ price: 1 }),
      });
      const after = db.prepare('SELECT price FROM bookings WHERE id = ?').get(custABookingId).price;
      assert.strictEqual(res.status, 403, `Expected 403, got ${res.status}`);
      assert.strictEqual(after, before, 'Price should not be modified');
      results.push('PASS: Test 1 - Customer attempts owner-only price change -> 403 (data unchanged)');
    }

    // Test 2: Customer attempts to read the activity log -> 403
    {
      const res = await fetch(`${baseUrl}/api/activity-logs`, {
        headers: { Cookie: custACookie },
      });
      assert.strictEqual(res.status, 403, `Expected 403, got ${res.status}`);
      results.push('PASS: Test 2 - Customer attempts to read activity log -> 403');
    }

    // Test 3: Customer attempts to archive another customer's booking -> 403
    {
      const before = db.prepare('SELECT archived FROM bookings WHERE id = ?').get(custBBookingId).archived;
      const res = await fetch(`${baseUrl}/api/bookings/${custBBookingId}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: custACookie },
        body: JSON.stringify({ reason: 'Unauthorized attempt' }),
      });
      const after = db.prepare('SELECT archived FROM bookings WHERE id = ?').get(custBBookingId).archived;
      assert.strictEqual(res.status, 403, `Expected 403, got ${res.status}`);
      assert.strictEqual(after, before, 'Other customer booking should remain unarchived');
      results.push("PASS: Test 3 - Customer attempts to archive another customer's booking -> 403 (data unchanged)");
    }

    // Test 4: Desk user attempts an owner-only operation (add staff) -> 403
    {
      const beforeCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
      const res = await fetch(`${baseUrl}/api/staff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: deskCookie },
        body: JSON.stringify({ username: 'rogue_staff', password: 'pw', role: 'desk' }),
      });
      const afterCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
      assert.strictEqual(res.status, 403, `Expected 403, got ${res.status}`);
      assert.strictEqual(afterCount, beforeCount, 'Users table should not be modified');
      results.push('PASS: Test 4 - Desk user attempts owner-only add staff -> 403 (data unchanged)');
    }

    // Test 5: Desk user attempts an operation forbidden by roles.csv (export month of bookings) -> 403
    {
      const res = await fetch(`${baseUrl}/api/bookings/export`, {
        headers: { Cookie: deskCookie },
      });
      assert.strictEqual(res.status, 403, `Expected 403, got ${res.status}`);
      results.push('PASS: Test 5 - Desk user attempts forbidden export of bookings -> 403');
    }

    // Test 6: Customer attempts to restore a booking without permission -> 403
    {
      const before = db.prepare('SELECT archived FROM bookings WHERE id = ?').get(archivedBookingId).archived;
      const res = await fetch(`${baseUrl}/api/bookings/${archivedBookingId}/restore`, {
        method: 'POST',
        headers: { Cookie: custACookie },
      });
      const after = db.prepare('SELECT archived FROM bookings WHERE id = ?').get(archivedBookingId).archived;
      assert.strictEqual(res.status, 403, `Expected 403, got ${res.status}`);
      assert.strictEqual(after, before, 'Archived booking should remain archived');
      results.push('PASS: Test 6 - Customer attempts to restore archived booking -> 403 (data unchanged)');
    }

    console.log('All 6 Authorization Tests Passed:');
    for (const line of results) {
      console.log(`  ${line}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('Authorization tests FAILED:', err);
  process.exit(1);
});
