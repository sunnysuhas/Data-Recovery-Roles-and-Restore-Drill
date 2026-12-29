let currentUser = null;
let showingArchived = false;

const loginSection = document.getElementById('login-section');
const appSection = document.getElementById('app-section');
const userBar = document.getElementById('user-bar');
const userBadge = document.getElementById('user-badge');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');
const logoutBtn = document.getElementById('logout-btn');
const bookingForm = document.getElementById('booking-form');
const bookingsBody = document.getElementById('bookings-body');
const bookingsTitle = document.getElementById('bookings-title');
const toggleArchivedBtn = document.getElementById('toggle-archived-btn');
const refreshBookingsBtn = document.getElementById('refresh-bookings-btn');
const activitySection = document.getElementById('activity-section');
const logsBody = document.getElementById('logs-body');
const refreshLogsBtn = document.getElementById('refresh-logs-btn');
const statusBanner = document.getElementById('status-banner');

function showBanner(msg, isError = false) {
  statusBanner.textContent = msg;
  statusBanner.classList.remove('hidden', 'error-banner');
  if (isError) statusBanner.classList.add('error-banner');
}

function clearBanner() {
  statusBanner.classList.add('hidden');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function setDefaultSlot() {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  tomorrow.setMinutes(0, 0, 0);
  const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  document.getElementById('booking-slot').value = local;
}

function renderAuthState() {
  if (!currentUser) {
    loginSection.classList.remove('hidden');
    appSection.classList.add('hidden');
    userBar.classList.add('hidden');
    return;
  }

  loginSection.classList.add('hidden');
  appSection.classList.remove('hidden');
  userBar.classList.remove('hidden');
  userBadge.textContent = `${currentUser.username} (${currentUser.role})`;

  if (currentUser.role === 'desk' || currentUser.role === 'owner') {
    toggleArchivedBtn.classList.remove('hidden');
  } else {
    toggleArchivedBtn.classList.add('hidden');
    showingArchived = false;
  }

  if (currentUser.role === 'owner') {
    activitySection.classList.remove('hidden');
    loadActivityLogs();
  } else {
    activitySection.classList.add('hidden');
  }

  setDefaultSlot();
  loadBookings();
}

async function loadBookings() {
  try {
    const query = showingArchived ? '?archived=1' : '';
    const data = await api(`/api/bookings${query}`);
    bookingsTitle.textContent = showingArchived ? 'Archived Bookings' : 'Active Bookings';
    toggleArchivedBtn.textContent = showingArchived ? 'View Active' : 'View Archived';
    bookingsBody.innerHTML = '';

    if (data.bookings.length === 0) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="7" class="muted">No bookings found.</td>';
      bookingsBody.appendChild(tr);
      return;
    }

    for (const b of data.bookings) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${b.id}</td>
        <td>${escapeHtml(b.customer_name)}</td>
        <td>${escapeHtml(b.phone)}</td>
        <td>${escapeHtml(b.service)}</td>
        <td>${escapeHtml(b.slot_time)}</td>
        <td>$${Number(b.price).toFixed(2)}</td>
        <td class="actions"></td>
      `;

      const actionsCell = tr.querySelector('.actions');
      if (!showingArchived) {
        const archiveBtn = document.createElement('button');
        archiveBtn.className = 'btn btn-danger btn-sm';
        archiveBtn.textContent = 'Archive';
        archiveBtn.onclick = () => archiveBooking(b.id);
        actionsCell.appendChild(archiveBtn);

        if (currentUser.role === 'owner') {
          const priceBtn = document.createElement('button');
          priceBtn.className = 'btn btn-secondary btn-sm';
          priceBtn.textContent = 'Edit Price';
          priceBtn.onclick = () => changePrice(b.id, b.price);
          actionsCell.appendChild(priceBtn);
        }
      } else if (currentUser.role === 'desk' || currentUser.role === 'owner') {
        const restoreBtn = document.createElement('button');
        restoreBtn.className = 'btn btn-success btn-sm';
        restoreBtn.textContent = 'Restore';
        restoreBtn.onclick = () => restoreBooking(b.id);
        actionsCell.appendChild(restoreBtn);
      }

      bookingsBody.appendChild(tr);
    }
  } catch (err) {
    showBanner(err.message, true);
  }
}

async function loadActivityLogs() {
  if (!currentUser || currentUser.role !== 'owner') return;
  try {
    const data = await api('/api/activity-logs');
    logsBody.innerHTML = '';
    for (const log of data.logs) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${log.id}</td>
        <td>${escapeHtml(log.username)}</td>
        <td>${escapeHtml(log.role)}</td>
        <td>${escapeHtml(log.action)}</td>
        <td>${log.booking_id ?? '-'}</td>
        <td>${escapeHtml(log.details || '')}</td>
        <td>${escapeHtml(log.created_at)}</td>
      `;
      logsBody.appendChild(tr);
    }
  } catch (err) {
    showBanner(err.message, true);
  }
}

async function archiveBooking(id) {
  let reason = '';
  if (currentUser.role === 'desk' || currentUser.role === 'owner') {
    reason = window.prompt('Enter archive reason:');
    if (!reason || !reason.trim()) return;
  }
  try {
    await api(`/api/bookings/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    showBanner(`Booking #${id} archived.`);
    await loadBookings();
    if (currentUser.role === 'owner') await loadActivityLogs();
  } catch (err) {
    showBanner(err.message, true);
  }
}

async function restoreBooking(id) {
  try {
    await api(`/api/bookings/${id}/restore`, { method: 'POST' });
    showBanner(`Booking #${id} restored.`);
    await loadBookings();
    if (currentUser.role === 'owner') await loadActivityLogs();
  } catch (err) {
    showBanner(err.message, true);
  }
}

async function changePrice(id, currentPrice) {
  const input = window.prompt('Enter new price:', String(currentPrice));
  if (input === null) return;
  try {
    await api(`/api/bookings/${id}/price`, {
      method: 'PATCH',
      body: JSON.stringify({ price: Number(input) }),
    });
    showBanner(`Updated price for booking #${id}.`);
    await loadBookings();
    await loadActivityLogs();
  } catch (err) {
    showBanner(err.message, true);
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.classList.add('hidden');
  clearBanner();
  const username = document.getElementById('login-username').value;
  const password = document.getElementById('login-password').value;

  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    currentUser = data.user;
    loginForm.reset();
    renderAuthState();
  } catch (err) {
    loginError.textContent = err.message;
    loginError.classList.remove('hidden');
  }
});

logoutBtn.addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  currentUser = null;
  clearBanner();
  renderAuthState();
});

bookingForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const slotInput = document.getElementById('booking-slot').value;
    const slotIso = new Date(slotInput).toISOString();
    await api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        customer_name: document.getElementById('customer-name').value,
        phone: document.getElementById('customer-phone').value,
        service: document.getElementById('booking-service').value,
        slot_time: slotIso,
      }),
    });
    bookingForm.reset();
    setDefaultSlot();
    showBanner('Booking created.');
    await loadBookings();
    if (currentUser.role === 'owner') await loadActivityLogs();
  } catch (err) {
    showBanner(err.message, true);
  }
});

toggleArchivedBtn.addEventListener('click', () => {
  showingArchived = !showingArchived;
  loadBookings();
});

refreshBookingsBtn.addEventListener('click', loadBookings);
refreshLogsBtn.addEventListener('click', loadActivityLogs);

(async function init() {
  try {
    const data = await api('/api/me');
    currentUser = data.user;
  } catch {
    currentUser = null;
  }
  renderAuthState();
})();
