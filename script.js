/* ============================================================
   Smart Medicine Dispenser — Multi-Patient & Multi-Device Logic
   Sections:
     1.  Configuration constants
     2.  State & Patient Database Storage
     3.  Auth & View Navigation (Login -> Directory -> Dashboard)
     4.  Patient Directory Management (Add / Select / Delete)
     5.  Centralized API helper (Per-Patient ESP32 REST endpoints)
     6.  Demo Seed Data (used ONLY when patient's ESP32 is offline)
     7.  Dose status model & helpers
     8.  Rendering: sensors, overview, alerts, medicine cards
     9.  Overview Detail Modal
     10. Rendering: configuration forms & dose history + CSV Export
     11. Container management (+ Add / - Remove)
     12. Demo Mode Workflow Simulator & Web Audio Chime
     13. Admin panel (Profile, Password, PIN Lock, ESP32 Settings)
     14. Connection & polling
     15. Clock, Toasts & Initialization
   ============================================================ */

/* ====================== 1. CONFIGURATION ====================== */

const DEFAULT_BASE_URL = 'http://192.168.4.1';
const STORAGE_KEY      = 'smd.multipatient.v1';

const MIN_CONTAINERS   = 1;
const MAX_CONTAINERS   = 12;
const DEFAULT_PIN      = '1234';
const DEFAULT_USER_ID  = 'admin';
const DEFAULT_PASSWORD = 'admin123';

const ENDPOINTS = {
  status:    '/api/status',
  medicines: '/api/medicines',
  doses:     '/api/doses',
  approve:   '/api/approve',
  alerts:    '/api/alerts',
};

const STATUS_INTERVAL = 5000;
const DATA_INTERVAL   = 15000;
const FETCH_TIMEOUT   = 4000;

/* ====================== 2. STATE & STORAGE ====================== */

function checkAuthPersisted() {
  return (
    localStorage.getItem(STORAGE_KEY + ':auth') === 'true' ||
    sessionStorage.getItem(STORAGE_KEY + ':auth') === 'true'
  );
}

let state = {
  isAuthenticated: checkAuthPersisted(),
  patients: [],
  activePatientId:
    localStorage.getItem(STORAGE_KEY + ':activePatient') ||
    sessionStorage.getItem(STORAGE_KEY + ':activePatient') ||
    null,

  // Active patient runtime state
  connected: false,
  baseUrl: DEFAULT_BASE_URL,
  medicines: [],
  doses: [],
  alerts: [],
  containerStatus: {},
  sensors: {
    irDetected: false,
    boxPresent: true,
    buzzerActive: false,
  },

  admin: {
    userId:   localStorage.getItem(STORAGE_KEY + ':userId')    || DEFAULT_USER_ID,
    password: localStorage.getItem(STORAGE_KEY + ':password')  || DEFAULT_PASSWORD,
    name:     localStorage.getItem(STORAGE_KEY + ':adminName') || 'Caregiver',
    role:     localStorage.getItem(STORAGE_KEY + ':adminRole') || 'Admin',
    pin:      localStorage.getItem(STORAGE_KEY + ':adminPin')  || DEFAULT_PIN,
    locked:   localStorage.getItem(STORAGE_KEY + ':locked') === 'true',
    sound:    localStorage.getItem(STORAGE_KEY + ':sound') !== 'false',
  },
};

function getActivePatient() {
  return state.patients.find((p) => p.id === state.activePatientId) || null;
}

function savePatientsToStorage() {
  localStorage.setItem(STORAGE_KEY + ':patients', JSON.stringify(state.patients));
}

function syncActivePatientRecord() {
  const patient = getActivePatient();
  if (!patient) return;
  patient.baseUrl   = state.baseUrl;
  patient.medicines = state.medicines;
  patient.doses     = state.doses;
  savePatientsToStorage();
}

function loadPatientsFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY + ':patients');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (e) { /* seed default patients */ }

  const seeded = [
    {
      id: 'pat-1',
      name: 'Ramesh Sharma',
      age: 68,
      gender: 'Male',
      condition: 'Diabetes & Hypertension',
      contact: '+91 98765 43210',
      baseUrl: 'http://192.168.4.1',
      medicines: defaultMedicinesSet1(),
      doses: defaultDosesSet1(),
    },
    {
      id: 'pat-2',
      name: 'Sunita Devi',
      age: 64,
      gender: 'Female',
      condition: 'Cardiac & Thyroid Care',
      contact: '+91 98765 43211',
      baseUrl: 'http://192.168.4.2',
      medicines: defaultMedicinesSet2(),
      doses: defaultDosesSet2(),
    },
  ];
  localStorage.setItem(STORAGE_KEY + ':patients', JSON.stringify(seeded));
  return seeded;
}

/* ====================== 3. AUTH & VIEW NAVIGATION ====================== */

function updateScreenView() {
  const loginView     = document.getElementById('loginView');
  const directoryView = document.getElementById('patientSelectView');
  const dashboardView = document.getElementById('dashboardView');

  if (!state.isAuthenticated) {
    loginView.hidden     = false;
    directoryView.hidden = true;
    dashboardView.hidden = true;
    return;
  }

  const activePatient = getActivePatient();
  if (!activePatient) {
    loginView.hidden     = true;
    directoryView.hidden = false;
    dashboardView.hidden = true;
    renderPatientDirectory();
    return;
  }

  loginView.hidden     = true;
  directoryView.hidden = true;
  dashboardView.hidden = false;

  state.baseUrl   = activePatient.baseUrl || DEFAULT_BASE_URL;
  state.medicines = Array.isArray(activePatient.medicines) ? activePatient.medicines : defaultMedicinesSet1();
  state.doses     = Array.isArray(activePatient.doses) ? activePatient.doses : [];
  state.alerts    = [];
  state.containerStatus = {};
  state.sensors   = { irDetected: false, boxPresent: true, buzzerActive: false };

  document.getElementById('baseUrlInput').value = state.baseUrl;
  document.getElementById('activePatientBanner').textContent =
    `Patient: ${activePatient.name} (${activePatient.age}y, ${activePatient.gender}) · Device: ${state.baseUrl}`;
  document.getElementById('adminModalPatientSub').textContent =
    `Managing database & ESP32 (${state.baseUrl}) for ${activePatient.name}`;

  setConnected(false);
  renderAdminUI();
  renderAll();
  connectToEsp32();
}

function handleLogin(e) {
  e.preventDefault();
  const uid      = document.getElementById('loginUserId').value.trim();
  const pass     = document.getElementById('loginPassword').value;
  const remember = document.getElementById('rememberMeCheck').checked;

  if (uid === state.admin.userId && pass === state.admin.password) {
    state.isAuthenticated = true;
    if (remember) {
      localStorage.setItem(STORAGE_KEY + ':auth', 'true');
      sessionStorage.removeItem(STORAGE_KEY + ':auth');
    } else {
      sessionStorage.setItem(STORAGE_KEY + ':auth', 'true');
      localStorage.removeItem(STORAGE_KEY + ':auth');
    }
    document.getElementById('loginForm').reset();
    document.getElementById('rememberMeCheck').checked = remember;
    document.getElementById('loginPassword').type = 'password';
    document.getElementById('togglePasswordBtn').textContent = 'Show';
    showToast(`Welcome back, ${state.admin.name}!`);
    updateScreenView();
  } else {
    showToast('Invalid Admin User ID or Password.', true);
  }
}

function togglePasswordVisibility() {
  const passInput = document.getElementById('loginPassword');
  const toggleBtn = document.getElementById('togglePasswordBtn');
  const isHidden  = passInput.type === 'password';
  passInput.type = isHidden ? 'text' : 'password';
  toggleBtn.textContent = isHidden ? 'Hide' : 'Show';
  toggleBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
}

function resetAdminCredentials() {
  if (!confirm('Reset Admin User ID and Password back to default (admin / admin123)?')) return;
  state.admin.userId   = DEFAULT_USER_ID;
  state.admin.password = DEFAULT_PASSWORD;
  localStorage.setItem(STORAGE_KEY + ':userId', DEFAULT_USER_ID);
  localStorage.setItem(STORAGE_KEY + ':password', DEFAULT_PASSWORD);
  showToast('Admin credentials reset to default.');
}

function handleLogout() {
  state.isAuthenticated = false;
  state.activePatientId = null;
  state.connected = false;
  localStorage.removeItem(STORAGE_KEY + ':auth');
  localStorage.removeItem(STORAGE_KEY + ':activePatient');
  sessionStorage.removeItem(STORAGE_KEY + ':auth');
  sessionStorage.removeItem(STORAGE_KEY + ':activePatient');
  closeAdminModal();
  showToast('Logged out successfully.');
  updateScreenView();
}

function switchPatient() {
  syncActivePatientRecord();
  state.activePatientId = null;
  state.connected = false;
  localStorage.removeItem(STORAGE_KEY + ':activePatient');
  sessionStorage.removeItem(STORAGE_KEY + ':activePatient');
  updateScreenView();
}

/* ====================== 4. PATIENT DIRECTORY ====================== */

function renderPatientDirectory() {
  document.getElementById('dirAdminBadge').textContent = `${state.admin.role}: ${state.admin.name}`;
  document.getElementById('patientCountLabel').textContent = state.patients.length;

  const grid = document.getElementById('patientGrid');
  if (state.patients.length === 0) {
    grid.innerHTML = '<p class="empty-note">No patients added yet. Click "+ Add New Patient" to create a profile.</p>';
    return;
  }

  grid.innerHTML = state.patients.map((p) => {
    const initials = p.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || 'PT';
    const medCount = Array.isArray(p.medicines) ? p.medicines.length : 0;

    return `
      <article class="patient-card">
        <div>
          <div class="patient-card-top">
            <span class="patient-avatar">${escapeHtml(initials)}</span>
            <div class="patient-meta">
              <h3>${escapeHtml(p.name)}</h3>
              <p>${escapeHtml(String(p.age))} yrs · ${escapeHtml(p.gender)} · ${escapeHtml(p.condition || 'General Care')}</p>
            </div>
          </div>

          <div class="patient-details" style="margin-top: 12px;">
            <div class="patient-detail-row">
              <span>Assigned Device IP</span>
              <span>${escapeHtml(p.baseUrl)}</span>
            </div>
            <div class="patient-detail-row">
              <span>Active Containers</span>
              <span>${medCount} Containers</span>
            </div>
            <div class="patient-detail-row">
              <span>Emergency Contact</span>
              <span>${escapeHtml(p.contact || 'Not set')}</span>
            </div>
          </div>
        </div>

        <div class="patient-card-actions">
          <button class="btn btn-primary" type="button" data-select-patient="${escapeHtml(p.id)}">
            Open Dispenser Dashboard
          </button>
          <button class="btn btn-danger btn-sm" type="button" data-delete-patient="${escapeHtml(p.id)}" title="Delete patient database">
            Delete
          </button>
        </div>
      </article>`;
  }).join('');
}

function selectPatient(patientId) {
  const exists = state.patients.some((p) => p.id === patientId);
  if (!exists) return;
  state.activePatientId = patientId;
  if (localStorage.getItem(STORAGE_KEY + ':auth') === 'true') {
    localStorage.setItem(STORAGE_KEY + ':activePatient', patientId);
  } else {
    sessionStorage.setItem(STORAGE_KEY + ':activePatient', patientId);
  }
  updateScreenView();
}

function handleAddPatient(e) {
  e.preventDefault();
  const name      = document.getElementById('newPatientName').value.trim();
  const age       = clampInt(document.getElementById('newPatientAge').value, 1, 120);
  const gender    = document.getElementById('newPatientGender').value;
  const condition = document.getElementById('newPatientCondition').value.trim() || 'General Care';
  const contact   = document.getElementById('newPatientContact').value.trim();
  const baseUrl   = document.getElementById('newPatientEspUrl').value.trim();

  if (!/^https?:\/\//i.test(baseUrl)) {
    showToast('Device URL must start with http:// or https://', true);
    return;
  }

  const newPatient = {
    id: 'pat-' + Date.now(),
    name,
    age,
    gender,
    condition,
    contact,
    baseUrl,
    medicines: [
      { id: 1, name: '', doseQty: 1, time: '08:00', freqPerDay: 1, initialStock: 30, remainingStock: 30 },
      { id: 2, name: '', doseQty: 1, time: '13:00', freqPerDay: 1, initialStock: 30, remainingStock: 30 },
      { id: 3, name: '', doseQty: 1, time: '20:00', freqPerDay: 1, initialStock: 30, remainingStock: 30 },
      { id: 4, name: '', doseQty: 1, time: '22:00', freqPerDay: 1, initialStock: 30, remainingStock: 30 },
    ],
    doses: [],
  };

  state.patients.push(newPatient);
  savePatientsToStorage();
  document.getElementById('addPatientForm').reset();
  document.getElementById('newPatientEspUrl').value = 'http://192.168.4.' + (state.patients.length + 1);
  document.getElementById('addPatientBackdrop').hidden = true;
  renderPatientDirectory();
  showToast(`Database created for ${name}.`);
}

function deletePatient(patientId) {
  const target = state.patients.find((p) => p.id === patientId);
  if (!target) return;
  if (!confirm(`Delete patient "${target.name}" and their entire medicine database?`)) return;

  state.patients = state.patients.filter((p) => p.id !== patientId);
  savePatientsToStorage();
  renderPatientDirectory();
  showToast(`Deleted database for ${target.name}.`);
}

/* ====================== 5. API HELPER ====================== */

function currentClientHM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

async function api(path, { method = 'GET', body = null } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(state.baseUrl.replace(/\/$/, '') + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    setConnected(true);
    return data;
  } catch (err) {
    setConnected(false);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const espApi = {
  getStatus:    () => api(`${ENDPOINTS.status}?t=${currentClientHM()}`),
  getMedicines: () => api(ENDPOINTS.medicines),
  saveMedicines:(list) => api(ENDPOINTS.medicines, {
    method: 'POST',
    body: { medicines: list, clientTime: currentClientHM() },
  }),
  getDoses:     () => api(ENDPOINTS.doses),
  sendApproval: (decision) => api(ENDPOINTS.approve, { method: 'POST', body: decision }),
  getAlerts:    () => api(ENDPOINTS.alerts),
};

/* ====================== 6. SEED DATA PER PATIENT ====================== */

function defaultMedicinesSet1() {
  return [
    { id: 1, name: 'Metformin',    doseQty: 1, time: '08:00', freqPerDay: 2, initialStock: 60, remainingStock: 44 },
    { id: 2, name: 'Amlodipine',   doseQty: 1, time: '08:00', freqPerDay: 1, initialStock: 30, remainingStock: 6 },
    { id: 3, name: 'Atorvastatin', doseQty: 2, time: '20:00', freqPerDay: 1, initialStock: 30, remainingStock: 30 },
    { id: 4, name: 'Vitamin D3',   doseQty: 1, time: '12:00', freqPerDay: 1, initialStock: 20, remainingStock: 0 },
  ];
}

function defaultDosesSet1() {
  return [
    { id: 1, containerId: 1, date: today(),     time: '08:00', medicine: 'Metformin',    qty: 1, status: 'Box Collected' },
    { id: 2, containerId: 2, date: today(),     time: '08:00', medicine: 'Amlodipine',   qty: 1, status: 'Box Collected' },
    { id: 3, containerId: 1, date: today(),     time: '08:00', medicine: 'Metformin',    qty: 1, status: 'Missed' },
    { id: 4, containerId: 3, date: yesterday(), time: '20:00', medicine: 'Atorvastatin', qty: 2, status: 'Approved' },
  ];
}

function defaultMedicinesSet2() {
  return [
    { id: 1, name: 'Thyronorm 50mcg', doseQty: 1, time: '07:00', freqPerDay: 1, initialStock: 60, remainingStock: 52 },
    { id: 2, name: 'Telmisartan',     doseQty: 1, time: '09:00', freqPerDay: 1, initialStock: 30, remainingStock: 24 },
    { id: 3, name: 'Calcium + D3',    doseQty: 1, time: '14:00', freqPerDay: 1, initialStock: 30, remainingStock: 5 },
    { id: 4, name: 'Aspirin 75mg',    doseQty: 1, time: '21:00', freqPerDay: 1, initialStock: 30, remainingStock: 28 },
  ];
}

function defaultDosesSet2() {
  return [
    { id: 1, containerId: 1, date: today(), time: '07:00', medicine: 'Thyronorm 50mcg', qty: 1, status: 'Box Collected' },
    { id: 2, containerId: 2, date: today(), time: '09:00', medicine: 'Telmisartan',     qty: 1, status: 'Box Collected' },
  ];
}

/* ====================== 7. STATUS MODEL & HELPERS ====================== */

const STATUS = {
  SCHEDULED:  'Scheduled',
  REMINDER:   'Reminder Active',
  DETECTED:   'Patient Detected',
  PREPARED:   'Dose Prepared',
  COLLECTED:  'Box Collected',
  MISSED:     'Missed',
  LATE:       'Late Approval Pending',
  APPROVED:   'Approved',
  REJECTED:   'Rejected',
};

const STATUS_CLASS = {
  [STATUS.SCHEDULED]: 'badge-gray',
  [STATUS.REMINDER]:  'badge-blue',
  [STATUS.DETECTED]:  'badge-blue',
  [STATUS.PREPARED]:  'badge-amber',
  [STATUS.COLLECTED]: 'badge-green',
  [STATUS.MISSED]:    'badge-red',
  [STATUS.LATE]:      'badge-amber',
  [STATUS.APPROVED]:  'badge-teal',
  [STATUS.REJECTED]:  'badge-red',
};

function badge(status) {
  return `<span class="badge ${STATUS_CLASS[status] || 'badge-gray'}">${escapeHtml(status)}</span>`;
}

function stockClass(remaining, initial) {
  if (remaining <= 0) return 'out';
  if (initial > 0 && remaining / initial <= 0.25) return 'low';
  return '';
}

function today() {
  return new Date().toISOString().slice(0, 10);
}
function yesterday() {
  return new Date(Date.now() - 86400000).toISOString().slice(0, 10);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function nextDose() {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  let best = null;
  for (const m of state.medicines) {
    if (!m.time || !m.name || m.remainingStock <= 0) continue;
    const [h, min] = m.time.split(':').map(Number);
    const t = h * 60 + min;
    if (t >= nowMin && (!best || t < best.t)) best = { t, m };
  }
  return best ? `${best.m.name} at ${best.m.time}` : 'None';
}

function getLowStockMedicines() {
  return state.medicines.filter((m) => m.initialStock > 0 && (m.remainingStock / m.initialStock) <= 0.25);
}

/* ====================== 8. RENDERING: SENSORS, OVERVIEW, ALERTS, CARDS ====================== */

function renderSensors() {
  const { irDetected, boxPresent, buzzerActive } = state.sensors;

  const irDot = document.getElementById('irDot');
  const irText = document.getElementById('irStatusText');
  irDot.className = 'sensor-dot' + (irDetected ? ' active-blue' : '');
  irText.textContent = irDetected ? 'Patient Detected' : 'Idle';

  const limitDot = document.getElementById('limitDot');
  const limitText = document.getElementById('limitStatusText');
  limitDot.className = 'sensor-dot ' + (boxPresent ? 'active-green' : 'active-amber');
  limitText.textContent = boxPresent ? 'Box Placed' : 'Box Removed';

  const buzzerDot = document.getElementById('buzzerDot');
  const buzzerText = document.getElementById('buzzerStatusText');
  buzzerDot.className = 'sensor-dot' + (buzzerActive ? ' active-amber' : '');
  buzzerText.textContent = buzzerActive ? 'Active (Alerting)' : 'Off';
}

function renderOverview() {
  document.getElementById('statContainers').textContent = state.medicines.length;
  document.getElementById('statUpcoming').textContent = nextDose();
  document.getElementById('statCollected').textContent =
    state.doses.filter((d) => d.status === STATUS.COLLECTED).length;
  document.getElementById('statMissed').textContent =
    state.doses.filter((d) => d.status === STATUS.MISSED || d.status === STATUS.REJECTED).length;
  document.getElementById('statLowStock').textContent = getLowStockMedicines().length;
}

function renderAlerts() {
  const list = document.getElementById('alertList');
  let items = [...state.alerts];

  state.medicines.forEach((m) => {
    if (m.remainingStock <= 0) {
      items.push({ severity: 'high', message: `Out of stock: ${m.name || 'Container ' + m.id} (Container ${m.id}).`, time: nowHM() });
    } else if (m.initialStock > 0 && m.remainingStock / m.initialStock <= 0.25) {
      items.push({ severity: 'medium', message: `Low stock: ${m.name || 'Container ' + m.id} — ${m.remainingStock} left.`, time: nowHM() });
    }
  });
  state.doses.forEach((d) => {
    if (d.status === STATUS.MISSED) {
      items.push({ severity: 'high', message: `Missed dose: ${d.medicine} at ${d.time} on ${d.date}.`, time: nowHM() });
    }
    if (d.status === STATUS.PREPARED) {
      items.push({ severity: 'medium', message: `Dose not collected: ${d.medicine} is prepared and waiting in the collection box.`, time: nowHM() });
    }
  });

  if (items.length === 0) {
    list.innerHTML = '<p class="empty-note">No active alerts.</p>';
    return;
  }
  list.innerHTML = items.slice(0, 12).map((a) => `
    <div class="alert-item severity-${a.severity || 'info'}">
      <div>${escapeHtml(a.message)}<time>${escapeHtml(a.time || '')}</time></div>
    </div>`).join('');
}

function renderApprovals() {
  const list = document.getElementById('approvalList');
  const pending = state.doses.filter((d) => d.status === STATUS.LATE);
  if (pending.length === 0) {
    list.innerHTML = '<h3>Late dose approvals</h3><p class="empty-note">No pending approval requests.</p>';
    return;
  }
  list.innerHTML = '<h3>Late dose approvals</h3>' + pending.map((d) => `
    <div class="approval-card">
      <div><span class="med">${escapeHtml(d.medicine)}</span> — arrived late on ${escapeHtml(d.date)} at ${escapeHtml(d.time)}. Approve to authorize dispensing.</div>
      <div class="config-actions">
        <button class="btn btn-primary" data-approve="${d.id}">Approve</button>
        <button class="btn btn-danger" data-reject="${d.id}">Reject</button>
      </div>
    </div>`).join('');
}

function renderMedicineCards() {
  const countLabel = document.getElementById('containerCountLabel');
  const addBtn     = document.getElementById('addContainerBtn');
  const removeBtn  = document.getElementById('removeContainerBtn');

  if (countLabel) countLabel.textContent = state.medicines.length;
  if (addBtn) addBtn.disabled = state.admin.locked || state.medicines.length >= MAX_CONTAINERS;
  if (removeBtn) removeBtn.disabled = state.admin.locked || state.medicines.length <= MIN_CONTAINERS;

  const grid = document.getElementById('medicineCards');
  grid.innerHTML = state.medicines.map((m) => {
    const status = state.containerStatus[m.id] || STATUS.SCHEDULED;
    const pct = m.initialStock > 0 ? Math.min(100, Math.round((m.remainingStock / m.initialStock) * 100)) : 0;
    return `
      <article class="med-card">
        <div class="med-card-head">
          <h3>${m.name ? escapeHtml(m.name) : '<em class="empty-note">Unconfigured</em>'}</h3>
          <span class="container-tag">Container ${m.id}</span>
        </div>
        <div class="med-rows">
          <div class="med-row"><span class="k">Quantity per dose</span><span class="v">${m.doseQty}</span></div>
          <div class="med-row"><span class="k">Scheduled time</span><span class="v">${m.time || '--:--'}</span></div>
          <div class="med-row"><span class="k">Frequency / day</span><span class="v">${m.freqPerDay}x</span></div>
          <div class="med-row"><span class="k">Initial stock</span><span class="v">${m.initialStock}</span></div>
          <div class="med-row"><span class="k">Remaining stock</span><span class="v">${m.remainingStock}</span></div>
          <div class="med-row"><span class="k">Next dose</span><span class="v ${m.name && m.remainingStock > 0 ? '' : 'empty'}">${m.remainingStock > 0 && m.time ? m.time : 'None'}</span></div>
          <div class="med-row"><span class="k">Dose status</span><span class="v">${badge(status)}</span></div>
        </div>
        <div class="stock-bar" title="${pct}% remaining"><div class="stock-fill ${stockClass(m.remainingStock, m.initialStock)}" style="width:${pct}%"></div></div>
      </article>`;
  }).join('');
}

/* ====================== 9. OVERVIEW DETAIL MODAL ====================== */

function openOverviewModal(type) {
  const titleEl = document.getElementById('overviewModalTitle');
  const subEl   = document.getElementById('overviewModalSub');
  const bodyEl  = document.getElementById('overviewModalBody');

  if (type === 'containers') {
    titleEl.textContent = `Medicine Containers (${state.medicines.length})`;
    subEl.textContent   = 'Overview of all configured containers for this patient';
    bodyEl.innerHTML    = `<div class="detail-list">` + state.medicines.map((m) => {
      const stkCls = m.remainingStock <= 0 ? 'badge-red' : (m.initialStock > 0 && m.remainingStock / m.initialStock <= 0.25 ? 'badge-amber' : 'badge-teal');
      return `
        <div class="detail-item">
          <div class="detail-item-main">
            <strong>Container ${m.id}: ${m.name ? escapeHtml(m.name) : 'Unconfigured'}</strong>
            <span>Dose: ${m.doseQty} pill(s) · Schedule: ${m.time || '--:--'} (${m.freqPerDay}x/day)</span>
          </div>
          <div class="detail-item-right">
            <span class="badge ${stkCls}">${m.remainingStock} / ${m.initialStock} left</span>
          </div>
        </div>`;
    }).join('') + `</div>`;

  } else if (type === 'upcoming') {
    titleEl.textContent = 'Upcoming Scheduled Doses';
    subEl.textContent   = 'All configured schedules sorted by time of day';
    const scheduled = state.medicines
      .filter((m) => m.name && m.time)
      .sort((a, b) => a.time.localeCompare(b.time));

    if (scheduled.length === 0) {
      bodyEl.innerHTML = '<p class="empty-note">No upcoming doses configured.</p>';
    } else {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      bodyEl.innerHTML = `<div class="detail-list">` + scheduled.map((m) => {
        const [h, min] = m.time.split(':').map(Number);
        const isTodayUpcoming = (h * 60 + min) >= nowMin;
        const badgeHtml = m.remainingStock <= 0
          ? '<span class="badge badge-red">Out of Stock</span>'
          : isTodayUpcoming
            ? '<span class="badge badge-teal">Today</span>'
            : '<span class="badge badge-gray">Tomorrow</span>';
        return `
          <div class="detail-item">
            <div class="detail-item-main">
              <strong>${escapeHtml(m.name)} (Container ${m.id})</strong>
              <span>Time: ${m.time} · Quantity: ${m.doseQty} · Stock: ${m.remainingStock}</span>
            </div>
            <div class="detail-item-right">${badgeHtml}</div>
          </div>`;
      }).join('') + `</div>`;
    }

  } else if (type === 'collected') {
    const collected = state.doses.filter((d) => d.status === STATUS.COLLECTED);
    titleEl.textContent = `Doses Collected (${collected.length})`;
    subEl.textContent   = 'Confirmed by collection box removal limit switch';
    if (collected.length === 0) {
      bodyEl.innerHTML = '<p class="empty-note">No doses collected yet.</p>';
    } else {
      bodyEl.innerHTML = `<div class="detail-list">` + collected.map((d) => `
        <div class="detail-item">
          <div class="detail-item-main">
            <strong>${escapeHtml(d.medicine)} (${d.qty} pill)</strong>
            <span>Date: ${escapeHtml(d.date)} · Time: ${escapeHtml(d.time)}</span>
          </div>
          <div class="detail-item-right">${badge(d.status)}</div>
        </div>`).join('') + `</div>`;
    }

  } else if (type === 'missed') {
    const missed = state.doses.filter((d) => d.status === STATUS.MISSED || d.status === STATUS.REJECTED);
    titleEl.textContent = `Missed & Rejected Doses (${missed.length})`;
    subEl.textContent   = 'Doses not taken within grace period or rejected by caregiver';
    if (missed.length === 0) {
      bodyEl.innerHTML = '<p class="empty-note">Great! No missed or rejected doses.</p>';
    } else {
      bodyEl.innerHTML = `<div class="detail-list">` + missed.map((d) => `
        <div class="detail-item">
          <div class="detail-item-main">
            <strong>${escapeHtml(d.medicine)} (${d.qty} pill)</strong>
            <span>Date: ${escapeHtml(d.date)} · Time: ${escapeHtml(d.time)}</span>
          </div>
          <div class="detail-item-right">${badge(d.status)}</div>
        </div>`).join('') + `</div>`;
    }

  } else if (type === 'lowstock') {
    const lowItems = getLowStockMedicines();
    titleEl.textContent = `Low & Out-of-Stock Medicines (${lowItems.length})`;
    subEl.textContent   = 'Containers at or below 25% remaining stock';
    if (lowItems.length === 0) {
      bodyEl.innerHTML = '<p class="empty-note">All containers have healthy stock levels.</p>';
    } else {
      bodyEl.innerHTML = `<div class="detail-list">` + lowItems.map((m) => {
        const isOut = m.remainingStock <= 0;
        return `
          <div class="detail-item">
            <div class="detail-item-main">
              <strong>${m.name ? escapeHtml(m.name) : 'Unconfigured'} (Container ${m.id})</strong>
              <span>Remaining: ${m.remainingStock} of ${m.initialStock} pills</span>
            </div>
            <div class="detail-item-right">
              <span class="badge ${isOut ? 'badge-red' : 'badge-amber'}">${isOut ? 'Out of Stock' : 'Low Stock'}</span>
            </div>
          </div>`;
      }).join('') + `</div>`;
    }
  }

  document.getElementById('overviewModalBackdrop').hidden = false;
}

function closeOverviewModal() {
  document.getElementById('overviewModalBackdrop').hidden = true;
}

/* ====================== 10. CONFIG FORMS, HISTORY & CSV EXPORT ====================== */

function renderConfigForms() {
  const locked = state.admin.locked;
  const notice = document.getElementById('configLockNotice');
  if (notice) notice.hidden = !locked;

  const grid = document.getElementById('configForms');
  grid.innerHTML = state.medicines.map((m) => `
    <form class="config-card ${locked ? 'locked' : ''}" data-container="${m.id}">
      <h3>Container ${m.id}</h3>
      <div class="field">
        <label for="name-${m.id}">Medicine name</label>
        <input id="name-${m.id}" name="name" type="text" maxlength="40" value="${escapeHtml(m.name)}" placeholder="e.g. Metformin" ${locked ? 'disabled' : ''} />
      </div>
      <div class="field-row">
        <div class="field">
          <label for="qty-${m.id}">Dose quantity</label>
          <input id="qty-${m.id}" name="doseQty" type="number" min="1" max="10" value="${m.doseQty}" ${locked ? 'disabled' : ''} />
        </div>
        <div class="field">
          <label for="freq-${m.id}">Frequency / day</label>
          <input id="freq-${m.id}" name="freqPerDay" type="number" min="1" max="6" value="${m.freqPerDay}" ${locked ? 'disabled' : ''} />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="time-${m.id}">Schedule time</label>
          <input id="time-${m.id}" name="time" type="time" value="${m.time}" ${locked ? 'disabled' : ''} />
        </div>
        <div class="field">
          <label for="stock-${m.id}">Initial stock</label>
          <input id="stock-${m.id}" name="initialStock" type="number" min="0" max="500" value="${m.initialStock}" ${locked ? 'disabled' : ''} />
        </div>
      </div>
      <div class="config-actions">
        <button class="btn btn-primary" type="submit" ${locked ? 'disabled' : ''}>Save &amp; Update</button>
        <span class="save-state" id="saveState-${m.id}"></span>
      </div>
    </form>`).join('');

  grid.querySelectorAll('form').forEach((form) => {
    form.addEventListener('submit', onConfigSave);
  });
}

async function onConfigSave(e) {
  e.preventDefault();
  if (state.admin.locked) {
    showToast('Configuration is locked. Unlock from Admin Settings first.', true);
    return;
  }

  const form = e.currentTarget;
  const id = Number(form.dataset.container);
  const stateEl = document.getElementById('saveState-' + id);
  const setSaveState = (text, cls) => {
    stateEl.textContent = text;
    stateEl.className = 'save-state' + (cls ? ' ' + cls : '');
  };

  const updated = state.medicines.map((m) => {
    if (m.id !== id) return m;
    const newInitial = clampInt(form.initialStock.value, 0, 500);
    const nextRemaining = (!state.connected && newInitial !== m.initialStock)
      ? newInitial
      : Math.min(m.remainingStock, newInitial);

    return {
      ...m,
      name: form.name.value.trim(),
      doseQty: clampInt(form.doseQty.value, 1, 10),
      freqPerDay: clampInt(form.freqPerDay.value, 1, 6),
      time: form.time.value,
      initialStock: newInitial,
      remainingStock: nextRemaining,
    };
  });

  setSaveState('Saving…');
  if (state.connected) {
    try {
      await espApi.saveMedicines(updated);
    } catch (err) {
      setSaveState('Save failed — ESP32 unreachable', 'err');
      showToast('Could not save to ESP32.', true);
      return;
    }
  }
  state.medicines = updated;
  syncActivePatientRecord();
  setSaveState('Saved', 'ok');
  showToast(`Container ${id} configuration saved.`);
  renderMedicineCards();
  renderOverview();
  renderAlerts();
}

function clampInt(value, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function renderHistory() {
  const body = document.getElementById('historyBody');
  if (state.doses.length === 0) {
    body.innerHTML = '<tr><td colspan="5" class="dim">No dose history yet.</td></tr>';
    return;
  }
  body.innerHTML = [...state.doses]
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
    .map((d) => `
      <tr>
        <td>${escapeHtml(d.date)}</td>
        <td>${escapeHtml(d.time)}</td>
        <td>${escapeHtml(d.medicine || '—')}</td>
        <td>${d.qty ?? '—'}</td>
        <td>${badge(d.status)}</td>
      </tr>`).join('');
}

function exportHistoryCsv() {
  const patient = getActivePatient();
  if (!patient) return;

  const lines = [
    ['Patient Name', patient.name],
    ['Age / Gender', `${patient.age} / ${patient.gender}`],
    ['Condition', patient.condition || 'N/A'],
    ['Device IP', state.baseUrl],
    [],
    ['Date', 'Time', 'Medicine', 'Quantity', 'Status'],
    ...state.doses.map((d) => [d.date, d.time, d.medicine || '', d.qty ?? '', d.status]),
  ];

  const csvContent = lines
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = patient.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `${safeName}-medicine-report-${today()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('Patient dose report downloaded (CSV).');
}

/* ====================== 11. CONTAINER MANAGEMENT ====================== */

async function addContainer() {
  if (state.admin.locked) {
    showToast('Unlock Admin Settings first to add containers.', true);
    return;
  }
  if (state.medicines.length >= MAX_CONTAINERS) {
    showToast(`Maximum ${MAX_CONTAINERS} containers allowed.`, true);
    return;
  }
  const nextId = state.medicines.length + 1;
  const newContainer = {
    id: nextId,
    name: '',
    doseQty: 1,
    time: '09:00',
    freqPerDay: 1,
    initialStock: 20,
    remainingStock: 20,
  };
  const updated = [...state.medicines, newContainer];

  if (state.connected) {
    try {
      await espApi.saveMedicines(updated);
    } catch (err) {
      showToast('Could not sync new container with ESP32.', true);
      return;
    }
  }
  state.medicines = updated;
  syncActivePatientRecord();
  showToast(`Container ${nextId} added.`);
  renderAll();
}

async function removeContainer() {
  if (state.admin.locked) {
    showToast('Unlock Admin Settings first to remove containers.', true);
    return;
  }
  if (state.medicines.length <= MIN_CONTAINERS) {
    showToast(`At least ${MIN_CONTAINERS} container is required.`, true);
    return;
  }
  const removedId = state.medicines[state.medicines.length - 1].id;
  const updated = state.medicines.slice(0, -1);

  if (state.connected) {
    try {
      await espApi.saveMedicines(updated);
    } catch (err) {
      showToast('Could not sync container removal with ESP32.', true);
      return;
    }
  }
  state.medicines = updated;
  syncActivePatientRecord();
  showToast(`Container ${removedId} removed.`);
  renderAll();
}

/* ====================== 12. SIMULATOR & AUDIO CHIME ====================== */

function playAlertChime(isUrgent = false) {
  if (!state.admin.sound) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isUrgent ? 880 : 660, ctx.currentTime);
    if (isUrgent) {
      osc.frequency.setValueAtTime(1046, ctx.currentTime + 0.16);
    }
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch (e) { /* ignore audio autoplay block */ }
}

function getTargetSimMedicine() {
  return state.medicines.find((m) => m.name && m.remainingStock > 0) || state.medicines[0];
}

function runWorkflowSimulation(step) {
  if (state.connected) {
    showToast('Simulator is only available in Demo Mode (ESP32 offline).', true);
    return;
  }
  const target = getTargetSimMedicine();
  if (!target) return;
  const medName = target.name || `Container ${target.id}`;

  if (step === 'reminder') {
    state.sensors = { irDetected: false, boxPresent: true, buzzerActive: true };
    state.containerStatus[target.id] = STATUS.REMINDER;
    playAlertChime(false);
    showToast(`Step 1: Buzzer active for ${medName} (Container ${target.id}).`);

  } else if (step === 'ir_arrive') {
    state.sensors = { irDetected: true, boxPresent: true, buzzerActive: false };
    state.containerStatus[target.id] = STATUS.PREPARED;
    showToast(`Step 2: IR sensor detected patient. ${medName} dispensed into collection box.`);

  } else if (step === 'box_collect') {
    state.sensors = { irDetected: false, boxPresent: false, buzzerActive: false };
    state.containerStatus[target.id] = STATUS.COLLECTED;
    target.remainingStock = Math.max(0, target.remainingStock - target.doseQty);
    state.doses.unshift({
      id: Date.now(),
      containerId: target.id,
      date: today(),
      time: nowHM(),
      medicine: medName,
      qty: target.doseQty,
      status: STATUS.COLLECTED,
    });
    syncActivePatientRecord();
    showToast(`Step 3: Limit switch confirmed box removed. ${medName} stock reduced by ${target.doseQty}.`);
    setTimeout(() => {
      state.sensors.boxPresent = true;
      renderSensors();
    }, 2500);

  } else if (step === 'late_req') {
    state.sensors = { irDetected: true, boxPresent: true, buzzerActive: false };
    state.containerStatus[target.id] = STATUS.LATE;
    state.doses.unshift({
      id: Date.now(),
      containerId: target.id,
      date: today(),
      time: nowHM(),
      medicine: medName,
      qty: target.doseQty,
      status: STATUS.LATE,
    });
    syncActivePatientRecord();
    playAlertChime(true);
    closeAdminModal();
    showToast(`Late arrival detected for ${medName}! Caregiver approval required.`, true);

  } else if (step === 'missed') {
    state.sensors = { irDetected: false, boxPresent: true, buzzerActive: false };
    state.containerStatus[target.id] = STATUS.MISSED;
    state.doses.unshift({
      id: Date.now(),
      containerId: target.id,
      date: today(),
      time: nowHM(),
      medicine: medName,
      qty: target.doseQty,
      status: STATUS.MISSED,
    });
    syncActivePatientRecord();
    playAlertChime(true);
    showToast(`Dose missed for ${medName} — caregiver notified.`, true);
  }

  renderAll();
}

/* ====================== 13. ADMIN PANEL LOGIC ====================== */

function renderAdminUI() {
  const { name, role, locked, sound } = state.admin;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || 'CG';

  document.getElementById('profileAvatar').textContent = initials;
  document.getElementById('profileNameDisplay').textContent = name;
  document.getElementById('profileRoleDisplay').textContent = `${role} · Settings`;

  document.getElementById('adminNameInput').value = name;
  document.getElementById('adminRoleInput').value = role;

  const soundBtn = document.getElementById('toggleSoundBtn');
  if (soundBtn) {
    soundBtn.textContent = sound ? 'Sound Alerts: ON' : 'Sound Alerts: OFF';
  }

  const lockBadge = document.getElementById('lockBadge');
  const toggleBtn = document.getElementById('toggleLockBtn');
  if (locked) {
    lockBadge.textContent = 'Locked';
    lockBadge.className = 'badge badge-amber';
    toggleBtn.textContent = 'Unlock Configuration';
    toggleBtn.className = 'btn btn-primary btn-sm';
  } else {
    lockBadge.textContent = 'Unlocked';
    lockBadge.className = 'badge badge-green';
    toggleBtn.textContent = 'Lock Configuration';
    toggleBtn.className = 'btn btn-secondary btn-sm';
  }
}

function toggleAlertSound() {
  state.admin.sound = !state.admin.sound;
  localStorage.setItem(STORAGE_KEY + ':sound', String(state.admin.sound));
  renderAdminUI();
  if (state.admin.sound) playAlertChime(false);
  showToast(`Sound alerts turned ${state.admin.sound ? 'ON' : 'OFF'}.`);
}

function openAdminModal() {
  renderAdminUI();
  document.getElementById('adminPinInput').value = '';
  document.getElementById('newPinInput').value = '';
  document.getElementById('adminNewPassInput').value = '';
  document.getElementById('adminModalBackdrop').hidden = false;
  document.getElementById('adminProfileBtn').setAttribute('aria-expanded', 'true');
}

function closeAdminModal() {
  document.getElementById('adminModalBackdrop').hidden = true;
  document.getElementById('adminProfileBtn').setAttribute('aria-expanded', 'false');
}

function saveAdminProfile() {
  const nameVal = document.getElementById('adminNameInput').value.trim() || 'Caregiver';
  const roleVal = document.getElementById('adminRoleInput').value.trim() || 'Admin';
  const newPass = document.getElementById('adminNewPassInput').value;

  state.admin.name = nameVal;
  state.admin.role = roleVal;
  localStorage.setItem(STORAGE_KEY + ':adminName', nameVal);
  localStorage.setItem(STORAGE_KEY + ':adminRole', roleVal);

  if (newPass.trim().length > 0) {
    if (newPass.trim().length < 4) {
      showToast('Password must be at least 4 characters.', true);
      return;
    }
    state.admin.password = newPass.trim();
    localStorage.setItem(STORAGE_KEY + ':password', state.admin.password);
    document.getElementById('adminNewPassInput').value = '';
  }

  renderAdminUI();
  showToast('Admin profile & credentials updated.');
}

function toggleConfigLock() {
  const enteredPin = document.getElementById('adminPinInput').value.trim();
  if (state.admin.locked) {
    if (enteredPin !== state.admin.pin) {
      showToast('Incorrect Admin PIN.', true);
      return;
    }
    state.admin.locked = false;
    showToast('Configuration unlocked.');
  } else {
    if (enteredPin && enteredPin !== state.admin.pin) {
      showToast('Incorrect Admin PIN.', true);
      return;
    }
    state.admin.locked = true;
    showToast('Configuration locked.');
  }
  localStorage.setItem(STORAGE_KEY + ':locked', String(state.admin.locked));
  document.getElementById('adminPinInput').value = '';
  renderAdminUI();
  renderAll();
}

function updateAdminPin() {
  const currentPin = document.getElementById('adminPinInput').value.trim();
  const newPin = document.getElementById('newPinInput').value.trim();
  if (currentPin !== state.admin.pin) {
    showToast('Enter current PIN correctly first.', true);
    return;
  }
  if (!/^\d{4}$/.test(newPin)) {
    showToast('New PIN must be exactly 4 digits.', true);
    return;
  }
  state.admin.pin = newPin;
  localStorage.setItem(STORAGE_KEY + ':adminPin', newPin);
  document.getElementById('adminPinInput').value = '';
  document.getElementById('newPinInput').value = '';
  showToast('Admin PIN updated successfully.');
}

function resetCurrentPatientData() {
  const patient = getActivePatient();
  if (!patient) return;
  state.medicines = defaultMedicinesSet1();
  state.doses = [];
  state.containerStatus = {};
  state.sensors = { irDetected: false, boxPresent: true, buzzerActive: false };
  syncActivePatientRecord();
  renderAll();
  showToast(`Reset medicine data for ${patient.name}.`);
}

/* ====================== 14. CONNECTION & POLLING ====================== */

function setConnected(isConnected) {
  state.connected = isConnected;
  const chip = document.getElementById('connectionChip');
  const text = document.getElementById('connectionText');
  const modeChip = document.getElementById('modeChip');
  const modeDesc = document.getElementById('modeDescription');

  chip.className = 'conn-chip' + (isConnected ? ' connected' : '');
  text.textContent = isConnected ? 'Connected' : 'Offline';

  if (modeChip) {
    modeChip.textContent = isConnected ? 'Live Hardware' : 'Demo Mode';
    modeChip.className = 'mode-chip' + (isConnected ? ' live' : '');
  }
  if (modeDesc) {
    modeDesc.textContent = isConnected
      ? `Connected to ESP32 (${state.baseUrl}). All configurations and statuses are synced live.`
      : `Currently using local database for this patient. Connect ESP32 at ${state.baseUrl} for live hardware sync.`;
  }
}

async function connectToEsp32() {
  if (!state.isAuthenticated || !getActivePatient()) return;
  try {
    const status = await espApi.getStatus();
    setConnected(true);
    if (status.sensors) {
      state.sensors = { ...state.sensors, ...status.sensors };
    }
    if (Array.isArray(status.medicines) && status.medicines.length > 0) {
      state.medicines = status.medicines;
      syncActivePatientRecord();
    }
    await refreshData();
    showToast('Connected to patient ESP32.');
    renderAll();
  } catch (err) {
    setConnected(false);
  }
}

async function refreshData() {
  if (!state.connected || !state.isAuthenticated || !getActivePatient()) return;
  try {
    const [meds, doses, alerts] = await Promise.allSettled([
      espApi.getMedicines(),
      espApi.getDoses(),
      espApi.getAlerts(),
    ]);
    if (meds.status === 'fulfilled' && Array.isArray(meds.value.medicines) && meds.value.medicines.length > 0) {
      state.medicines = meds.value.medicines;
    }
    if (doses.status === 'fulfilled' && Array.isArray(doses.value.doses)) {
      state.doses = doses.value.doses;
    }
    if (alerts.status === 'fulfilled' && Array.isArray(alerts.value.alerts)) {
      state.alerts = alerts.value.alerts;
    }
    syncActivePatientRecord();
    renderAll();
  } catch (err) {
    console.warn('refreshData failed:', err);
  }
}

async function decideApproval(doseId, decision) {
  const dose = state.doses.find((d) => d.id === doseId);
  if (!dose) return;
  if (state.connected) {
    try {
      await espApi.sendApproval({ doseId, decision });
    } catch (err) {
      showToast('Could not reach ESP32 to send the decision.', true);
      return;
    }
  } else {
    dose.status = decision === 'approve' ? STATUS.APPROVED : STATUS.REJECTED;
    if (dose.containerId) {
      state.containerStatus[dose.containerId] = dose.status;
    }
    syncActivePatientRecord();
  }
  showToast(decision === 'approve'
    ? `Approved: authorized dispensing command sent for ${dose.medicine}.`
    : `Rejected: dose for ${dose.medicine} stays marked as missed/rejected.`);
  renderAll();
}

function startPolling() {
  setInterval(async () => {
    if (state.connected && state.isAuthenticated && getActivePatient()) {
      try {
        const status = await espApi.getStatus();
        if (status && status.sensors) {
          state.sensors = { ...state.sensors, ...status.sensors };
          renderSensors();
        }
      } catch (err) {
        setConnected(false);
        showToast('ESP32 connection lost.', true);
        renderAll();
      }
    }
  }, STATUS_INTERVAL);
  setInterval(refreshData, DATA_INTERVAL);
}

/* ====================== 15. CLOCK, TOASTS & INITIALIZATION ====================== */

function tickClock() {
  const now = new Date();
  document.getElementById('clockTime').textContent = now.toLocaleTimeString();
  document.getElementById('clockDate').textContent = now.toLocaleDateString(undefined, {
    weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
  });
}

let toastTimer = null;
function showToast(message, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3500);
}

function nowHM() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderAll() {
  renderSensors();
  renderOverview();
  renderApprovals();
  renderAlerts();
  renderMedicineCards();
  renderConfigForms();
  renderHistory();
}

function init() {
  state.patients = loadPatientsFromStorage();

  // View 1: Login Form & Auth Controls
  document.getElementById('loginForm').addEventListener('submit', handleLogin);
  document.getElementById('togglePasswordBtn').addEventListener('click', togglePasswordVisibility);
  document.getElementById('resetAuthBtn').addEventListener('click', resetAdminCredentials);

  // View 2: Patient Directory events
  document.getElementById('dirLogoutBtn').addEventListener('click', handleLogout);
  document.getElementById('openAddPatientBtn').addEventListener('click', () => {
    document.getElementById('newPatientEspUrl').value = 'http://192.168.4.' + (state.patients.length + 1);
    document.getElementById('addPatientBackdrop').hidden = false;
  });
  document.getElementById('closeAddPatientBtn').addEventListener('click', () => {
    document.getElementById('addPatientBackdrop').hidden = true;
  });
  document.getElementById('cancelAddPatientBtn').addEventListener('click', () => {
    document.getElementById('addPatientBackdrop').hidden = true;
  });
  document.getElementById('addPatientBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'addPatientBackdrop') document.getElementById('addPatientBackdrop').hidden = true;
  });
  document.getElementById('addPatientForm').addEventListener('submit', handleAddPatient);

  document.getElementById('patientGrid').addEventListener('click', (e) => {
    const selectId = e.target.getAttribute('data-select-patient');
    const deleteId = e.target.getAttribute('data-delete-patient');
    if (selectId) selectPatient(selectId);
    if (deleteId) deletePatient(deleteId);
  });

  // View 3: Dashboard Switch Patient, Export CSV & Logout
  document.getElementById('switchPatientBtn').addEventListener('click', switchPatient);
  document.getElementById('dashLogoutBtn').addEventListener('click', handleLogout);
  document.getElementById('exportCsvBtn').addEventListener('click', exportHistoryCsv);

  // Overview clickable cards
  document.querySelectorAll('.stat-btn[data-overview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openOverviewModal(btn.getAttribute('data-overview'));
    });
  });
  document.getElementById('closeOverviewModalBtn').addEventListener('click', closeOverviewModal);
  document.getElementById('overviewModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'overviewModalBackdrop') closeOverviewModal();
  });

  // Admin Modal open / close
  document.getElementById('adminProfileBtn').addEventListener('click', openAdminModal);
  document.getElementById('closeAdminModalBtn').addEventListener('click', closeAdminModal);
  document.getElementById('adminModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'adminModalBackdrop') closeAdminModal();
  });

  // Escape key closes open modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('adminModalBackdrop').hidden) closeAdminModal();
      if (!document.getElementById('overviewModalBackdrop').hidden) closeOverviewModal();
      if (!document.getElementById('addPatientBackdrop').hidden) document.getElementById('addPatientBackdrop').hidden = true;
    }
  });

  // Admin Settings actions
  document.getElementById('saveProfileBtn').addEventListener('click', saveAdminProfile);
  document.getElementById('toggleSoundBtn').addEventListener('click', toggleAlertSound);
  document.getElementById('toggleLockBtn').addEventListener('click', toggleConfigLock);
  document.getElementById('changePinBtn').addEventListener('click', updateAdminPin);
  document.getElementById('resetDemoBtn').addEventListener('click', resetCurrentPatientData);

  // Demo Mode Workflow Simulator buttons
  document.getElementById('simulatorSection').addEventListener('click', (e) => {
    const step = e.target.getAttribute('data-sim');
    if (step) runWorkflowSimulation(step);
  });

  document.getElementById('connectBtn').addEventListener('click', () => {
    const value = document.getElementById('baseUrlInput').value.trim();
    if (!/^https?:\/\//i.test(value)) {
      showToast('Base URL must start with http:// or https://', true);
      return;
    }
    state.baseUrl = value;
    syncActivePatientRecord();
    const activePatient = getActivePatient();
    if (activePatient) {
      document.getElementById('activePatientBanner').textContent =
        `Patient: ${activePatient.name} (${activePatient.age}y, ${activePatient.gender}) · Device: ${state.baseUrl}`;
    }
    connectToEsp32();
  });

  // Add / Remove container controls
  document.getElementById('addContainerBtn').addEventListener('click', addContainer);
  document.getElementById('removeContainerBtn').addEventListener('click', removeContainer);

  // Approval / reject buttons
  document.getElementById('approvalList').addEventListener('click', (e) => {
    const approveId = e.target.getAttribute('data-approve');
    const rejectId  = e.target.getAttribute('data-reject');
    if (approveId) decideApproval(Number(approveId), 'approve');
    if (rejectId)  decideApproval(Number(rejectId), 'reject');
  });

  tickClock();
  setInterval(tickClock, 1000);
  updateScreenView();
  startPolling();
}

document.addEventListener('DOMContentLoaded', init);
