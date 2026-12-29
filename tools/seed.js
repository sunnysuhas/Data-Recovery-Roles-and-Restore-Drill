const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { openDatabase } = require('../src/db');

function main() {
  const db = openDatabase();

  const accounts = [
    {
      username: process.env.DEMO_CUSTOMER_USER || 'customer1',
      password: process.env.DEMO_CUSTOMER_PASSWORD || crypto.randomBytes(8).toString('hex'),
      role: 'customer',
      generated: !process.env.DEMO_CUSTOMER_PASSWORD,
    },
    {
      username: process.env.DEMO_DESK_USER || 'desk1',
      password: process.env.DEMO_DESK_PASSWORD || crypto.randomBytes(8).toString('hex'),
      role: 'desk',
      generated: !process.env.DEMO_DESK_PASSWORD,
    },
    {
      username: process.env.DEMO_OWNER_USER || 'owner1',
      password: process.env.DEMO_OWNER_PASSWORD || crypto.randomBytes(8).toString('hex'),
      role: 'owner',
      generated: !process.env.DEMO_OWNER_PASSWORD,
    },
  ];

  const upsert = db.prepare(`
    INSERT INTO users (username, password_hash, role)
    VALUES (?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET
      password_hash = excluded.password_hash,
      role = excluded.role
  `);

  console.log('Local demo accounts created/updated:');
  for (const acc of accounts) {
    const hash = bcrypt.hashSync(acc.password, 10);
    upsert.run(acc.username, hash, acc.role);
    console.log(
      `  - role=${acc.role} username=${acc.username} password=${acc.password}${
        acc.generated ? ' (generated)' : ''
      }`
    );
  }

  const bookingCount = db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
  if (bookingCount === 0) {
    const customer = db.prepare("SELECT id FROM users WHERE username = ?").get(accounts[0].username);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const insertBooking = db.prepare(`
      INSERT INTO bookings (user_id, customer_name, phone, service, slot_time, price)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertBooking.run(customer.id, 'Sample Customer', '555-0101', 'Consultation', `${tomorrow}T10:00:00Z`, 50);
    insertBooking.run(customer.id, 'Sample Customer', '555-0101', 'Follow-up', `${tomorrow}T14:00:00Z`, 35);
    console.log('Added 2 synthetic sample bookings.');
  }

  db.close();
}

main();
