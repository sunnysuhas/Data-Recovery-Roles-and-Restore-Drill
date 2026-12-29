# Task 6: Data Recovery, Roles and Restore Drill

## 1. Project Overview

This is a simple, secure booking management web application built for Torodo's Foundation-level internship Task 6 (8 mandatory certificate steps). It provides:

- Session-based authentication using `bcryptjs` password hashing and HTTP-only cookies
- Three-role server-side authorization (`customer`, `desk`, `owner`) matching `roles.csv`
- Soft deletion (archiving and restoring bookings) instead of permanent deletion
- Server-timestamped activity logging for the `owner` role
- Consistent SQLite database backup and restore CLI scripts
- A verified, timed restore drill on an isolated test database
- Six automated server-side authorization tests

## 2. Technologies Used

- **Runtime:** Node.js (v23.11.1)
- **Web Framework:** Express (`express`) + `cookie-parser`
- **Database:** SQLite via `better-sqlite3` (WAL mode + online backup API)
- **Password Hashing:** `bcryptjs`
- **Frontend:** Vanilla HTML, CSS, and JavaScript (`public/`)

## 3. Installation Instructions

```bash
npm install
```

## 4. Application Startup Commands

Start the server:

```bash
npm start
```

The application listens on `http://localhost:3000` by default (configurable via the `PORT` environment variable).

## 5. How to Create Demo Users Securely

Demo passwords are never hardcoded or committed to Git. Use `tools/seed.js` with environment variables (or let it generate random one-time passwords printed to your terminal):

```powershell
$env:DEMO_CUSTOMER_PASSWORD="<your-local-customer-password>"
$env:DEMO_DESK_PASSWORD="<your-local-desk-password>"
$env:DEMO_OWNER_PASSWORD="<your-local-owner-password>"
npm run seed
```

Or run `npm run seed` without environment variables to generate random local passwords and print them once to stdout.

## 6. Login and Logout Instructions

1. Open `http://localhost:3000` in your browser.
2. Enter a seeded username (e.g. `customer1`, `desk1`, or `owner1`) and its password, then click **Login**.
3. The server verifies the password hash with `bcryptjs`, creates an unpredictable 32-byte random session ID in the `sessions` table, and sets an `HttpOnly`, `SameSite=Lax` cookie (`session_id`).
4. Click **Logout** in the top-right header to delete the session from SQLite and clear the cookie.

## 7. Three-Role Permission Table (`roles.csv`)

| Action | `customer` | `desk` | `owner` |
| --- | --- | --- | --- |
| See free slots | Yes | Yes | Yes |
| Book a slot | Own only | Any | Any |
| Cancel (archive) a booking | Own only, at least 6 hours before slot | Any, with a reason | Any, with a reason |
| Restore an archived booking | No | Yes | Yes |
| See full phone numbers | Own only | Today's bookings only (others masked) | Any |
| Change a price | No | No | Any |
| Delete a booking forever | No | No | No |
| Export a month of bookings | No | No | Any |
| See the activity log | No | No | Any |
| Add or remove staff | No | No | Yes |
| Restore a database backup (CLI) | No | No | Yes (with a second person, offline CLI) |

## 8. Explanation of Server-Side Authorization

All authorization checks are centralized in `can(role, action)` and `getPermissionRule(role, action)` inside `src/authz.js`:

- Unauthenticated requests to any protected `/api/*` endpoint receive **HTTP 401**.
- Authenticated requests where `can(req.user.role, action)` is `false` (or where ownership, 6-hour cancellation window, or required reason rules fail) receive **HTTP 403** before any database write occurs.
- Hiding buttons in the UI is only for convenience; security is enforced strictly on the server.

## 9. How Archiving Works

- Bookings are never permanently deleted (`DELETE /api/bookings/:id` returns **HTTP 403** for all roles).
- `POST /api/bookings/:id/archive` sets `archived = 1`, `archived_at = datetime('now')`, and `archive_reason`.
- Active booking queries filter `WHERE archived = 0` so archived rows are hidden from normal lists while preserving all original fields in SQLite.
- `desk` and `owner` users can view archived bookings (`GET /api/bookings?archived=1`) and restore them via `POST /api/bookings/:id/restore`, which resets `archived = 0`, `archived_at = NULL`, and `archive_reason = NULL`.

## 10. How the Activity Log Works

- The `activity_logs` table records `id`, `user_id`, `action`, `booking_id`, `details`, and server-generated `created_at`.
- Logged actions include `USER_LOGIN`, `USER_LOGOUT`, `BOOKING_CREATED`, `BOOKING_ARCHIVED`, `BOOKING_RESTORED`, `BOOKING_PRICE_CHANGED`, `BOOKINGS_EXPORTED`, `STAFF_ADDED`, and `STAFF_REMOVED`.
- Only the `owner` role can read `GET /api/activity-logs` (returns **HTTP 403** for `customer` and `desk`).

## 11. How to Create a Database Backup

Run the backup script, which uses SQLite's online backup API (`better-sqlite3` `db.backup()`), saves a timestamped `.db` file in `local-backups/`, refuses to overwrite existing files, and verifies `PRAGMA integrity_check`:

```bash
npm run backup
```

## 12. Step-by-Step Restoration Instructions

Follow these steps to restore the database from a backup file:

1. **Stop the running application server** so no writes or open connections remain on `data/bookings.db` (e.g. `Ctrl+C` in the server terminal).
2. **Choose a backup file** from `local-backups/` (for example, `local-backups/bookings-backup-2026-12-29T06-35-47-157Z.db`).
3. **Run the restore script** with `--file`:
   ```bash
   node tools/restore.js --file local-backups/<backup-filename>.db
   ```
   The script automatically:
   - Verifies the selected backup with `PRAGMA integrity_check` before making changes
   - Saves a safety copy of the current database (`local-backups/pre-restore-safety-<timestamp>.db`)
   - Removes stale `-wal` / `-shm` files
   - Restores the database using SQLite's backup API
   - Verifies the restored booking count and `PRAGMA integrity_check`
4. **Restart the application server** with `npm start` and confirm bookings load in the UI.

## 13. How to Run the Restore Drill

Run the automated, timed restore drill against an isolated temporary SQLite database (it never touches `data/bookings.db`):

```bash
npm run drill
```

The script creates 5 synthetic bookings, backs them up, starts a timer, deletes all bookings, restores from the backup, stops the timer, verifies all 5 booking IDs and details match, and writes `docs/restore-drill.md`.

## 14. Actual Restore Duration and Booking Counts

From `docs/restore-drill.md`:

- **Booking count before deletion:** 5
- **Booking count after deletion:** 0
- **Booking count after restoration:** 5
- **Restore duration:** 0m 0.028s (27.9 ms)
- **Database integrity result:** `ok`
- **Overall Result:** PASS

## 15. How to Run the Six Authorization Tests

```bash
npm test
```

## 16. Actual Test Results

All 6 authorization tests passed (`node tests/authz.test.js`):

1. `PASS`: Customer attempts owner-only price change (`PATCH /api/bookings/:id/price`) → `403` (price unchanged)
2. `PASS`: Customer attempts to read activity log (`GET /api/activity-logs`) → `403`
3. `PASS`: Customer attempts to archive another customer's booking (`POST /api/bookings/:otherId/archive`) → `403` (booking remains unarchived)
4. `PASS`: Desk user attempts owner-only add staff (`POST /api/staff`) → `403` (users count unchanged)
5. `PASS`: Desk user attempts forbidden export of bookings (`GET /api/bookings/export`) → `403`
6. `PASS`: Customer attempts to restore archived booking (`POST /api/bookings/:id/restore`) → `403` (booking remains archived)
