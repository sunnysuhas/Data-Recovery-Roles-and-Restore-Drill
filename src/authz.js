const ROLE_PERMISSIONS = {
  customer: {
    see_free_slots: true,
    book_slot: 'own',
    cancel_booking: 'own_6h',
    restore_booking: false,
    see_full_phone: 'own',
    change_price: false,
    delete_forever: false,
    export_month: false,
    see_activity_log: false,
    manage_staff: false,
    restore_backup: false,
  },
  desk: {
    see_free_slots: true,
    book_slot: 'any',
    cancel_booking: 'any_with_reason',
    restore_booking: true,
    see_full_phone: 'today_only',
    change_price: false,
    delete_forever: false,
    export_month: false,
    see_activity_log: false,
    manage_staff: false,
    restore_backup: false,
  },
  owner: {
    see_free_slots: true,
    book_slot: 'any',
    cancel_booking: 'any_with_reason',
    restore_booking: true,
    see_full_phone: 'any',
    change_price: true,
    delete_forever: false,
    export_month: true,
    see_activity_log: true,
    manage_staff: true,
    restore_backup: 'with_second_person',
  },
};

/**
 * Centralized authorization check matching roles.csv.
 * Returns true if the role is allowed to perform the action, false otherwise.
 */
function can(role, action) {
  if (!role || !ROLE_PERMISSIONS[role]) {
    return false;
  }
  return Boolean(ROLE_PERMISSIONS[role][action]);
}

function getPermissionRule(role, action) {
  if (!role || !ROLE_PERMISSIONS[role]) {
    return false;
  }
  return ROLE_PERMISSIONS[role][action] ?? false;
}

function maskPhone(phone) {
  if (!phone) return '';
  const digits = String(phone).replace(/\s+/g, '');
  if (digits.length <= 4) return '****';
  return '***-***-' + digits.slice(-4);
}

function formatPhoneForRole(role, viewerUserId, booking) {
  const rule = getPermissionRule(role, 'see_full_phone');
  if (rule === 'any') {
    return booking.phone;
  }
  if (rule === 'own') {
    return booking.user_id === viewerUserId ? booking.phone : maskPhone(booking.phone);
  }
  if (rule === 'today_only') {
    const today = new Date().toISOString().slice(0, 10);
    const bookingDate = String(booking.slot_time || '').slice(0, 10);
    return bookingDate === today ? booking.phone : maskPhone(booking.phone);
  }
  return maskPhone(booking.phone);
}

module.exports = {
  ROLE_PERMISSIONS,
  can,
  getPermissionRule,
  maskPhone,
  formatPhoneForRole,
};
