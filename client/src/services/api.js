import axios from 'axios';
import { demoState } from './demoData';

export function isStaticDemoMode() {
  if (process.env.REACT_APP_STATIC_DEMO === 'true') return true;
  try {
    return localStorage.getItem('aegis_demo_mode') === 'true';
  } catch {
    return false;
  }
}

export function enableStaticDemoSession() {
  localStorage.setItem('aegis_demo_mode', 'true');
  localStorage.setItem('token', 'demo-static-token');
  localStorage.setItem('user', JSON.stringify({ id: 'demo', username: 'demo_reviewer', role: 'analyst' }));
}

const api = axios.create({
  baseURL: process.env.REACT_APP_API_URL || '/api',
  headers: { 'Content-Type': 'application/json' }
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !isStaticDemoMode()) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (!window.location.pathname.includes('/login')) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(err);
  }
);

const ok = (data) => Promise.resolve({ data });

export const login = (username, password) =>
  api.post('/auth/login', { username, password });
export const register = (username, password) =>
  api.post('/auth/register', { username, password });
export const getMe = () => (isStaticDemoMode() ? ok({ id: 'demo', username: 'demo_reviewer', role: 'analyst' }) : api.get('/auth/me'));

export const getDashboard = () => {
  if (!isStaticDemoMode()) return api.get('/dashboard');
  const open = demoState.findings.filter((f) => f.status === 'open');
  return ok({
    riskScore: 68,
    severityBreakdown: {
      critical: open.filter((f) => f.severity === 'critical').length,
      high: open.filter((f) => f.severity === 'high').length,
      medium: 0,
      low: 0,
      info: 0
    },
    totalOpenFindings: open.length,
    fpRate: 0.071,
    wcetCompliance: 1.0,
    scanTrend: [{ label: 'Baseline', riskScore: 68, findings: 2 }],
    recentProjects: demoState.projects,
    recentScans: demoState.scans,
    recentFindings: open,
    pipelineStatus: null,
    runningScanId: null
  });
};

export const getProjects = () => (isStaticDemoMode() ? ok(demoState.projects) : api.get('/projects'));
export const getProject = (id) => (isStaticDemoMode() ? ok(demoState.projects.find((p) => p._id === id)) : api.get(`/projects/${id}`));
export const createProject = (data) => {
  if (!isStaticDemoMode()) return api.post('/projects', data);
  const created = { ...data, _id: `demo-proj-${Date.now()}`, status: 'imported', riskScore: 0 };
  demoState.projects.unshift(created);
  return ok(created);
};
export const deleteProject = (id) => api.delete(`/projects/${id}`);

export const getFindings = (params = {}) => {
  if (!isStaticDemoMode()) return api.get('/findings', { params });
  let items = [...demoState.findings];
  if (params.severity) items = items.filter((f) => f.severity === params.severity);
  if (params.status) items = items.filter((f) => f.status === params.status);
  return ok({ items, pagination: { page: 1, limit: 50, total: items.length, pages: 1 } });
};

export const getFinding = (id) => (isStaticDemoMode() ? ok(demoState.findings.find((f) => f._id === id) || demoState.findings[0]) : api.get(`/findings/${id}`));

export const updateFinding = (id, data) => {
  if (!isStaticDemoMode()) return api.patch(`/findings/${id}`, data);
  const f = demoState.findings.find((item) => item._id === id);
  if (f) Object.assign(f, data);
  return ok(f);
};

export const reverifyFinding = (id) => {
  if (!isStaticDemoMode()) return api.post(`/findings/${id}/reverify`);
  const f = demoState.findings.find((item) => item._id === id);
  if (f) f.reverifyAttempts = (f.reverifyAttempts || 0) + 1;
  return ok({ finding: f, escalated: false, message: 'Demo snapshot Z3 verification complete.' });
};

export const generateCandidates = (id) => {
  if (!isStaticDemoMode()) return api.post(`/findings/${id}/candidates`);
  return getFinding(id);
};

export const verifyCandidate = (id, idx) => {
  if (!isStaticDemoMode()) return api.post(`/findings/${id}/candidates/${idx}/verify`);
  const f = demoState.findings.find((item) => item._id === id);
  if (f && f.candidateFixes?.[idx]) {
    f.candidateFixes[idx].status = 'passed';
    f.candidateFixes[idx].z3Output = '; Demo Z3 Proof\n(assert (<= packet_len sensor_buf_cap))\n(check-sat) ; -> unsat';
    f.status = 'accepted';
    f.z3Status = 'unsat';
    f.reverifyAttempts = (f.reverifyAttempts || 0) + 1;
  }
  return ok({ finding: f, escalated: false, message: 'Candidate passed Z3 verification (unsat — exploit path eliminated).' });
};

export const getScans = (params) => (isStaticDemoMode() ? ok(demoState.scans) : api.get('/scans', { params }));
export const startScan = (data) => (isStaticDemoMode() ? ok(demoState.scans[0]) : api.post('/scans', data));
export const getScan = (id) => (isStaticDemoMode() ? ok(demoState.scans[0]) : api.get(`/scans/${id}`));
export const cancelScan = (id) => api.post(`/scans/${id}/cancel`);

export const getTranspilations = (params) => (isStaticDemoMode() ? ok(demoState.transpilations) : api.get('/transpilation', { params }));
export const startTranspilation = (data) => (isStaticDemoMode() ? ok(demoState.transpilations[0]) : api.post('/transpilation', data));
export const updateTranspilation = (id, data) => {
  if (!isStaticDemoMode()) return api.patch(`/transpilation/${id}`, data);
  const t = demoState.transpilations.find((x) => x._id === id);
  if (t) Object.assign(t, data);
  return ok(t);
};
export const runDifferentialTest = (id) => {
  if (!isStaticDemoMode()) return api.post(`/transpilation/${id}/differential-test`);
  const t = demoState.transpilations.find((x) => x._id === id);
  const differentialResult = {
    mode: 'symbolic-boundary-vectors',
    compiled: true,
    equivalenceNote: 'Memory safety verified via borrow-checker rules; differential vectors verify boundary rejection behavior.',
    vectors: [
      { name: 'normal_bounded_copy', destLen: 32, srcLen: 16, expected: 'pass' },
      { name: 'overflow_rejected', destLen: 16, srcLen: 64, expected: 'rust_rejects_c_overflows' }
    ]
  };
  if (t) t.differentialResult = differentialResult;
  return ok({ item: t, differentialResult });
};

export const getWCET = (params) => (isStaticDemoMode() ? ok(demoState.wcet) : api.get('/wcet', { params }));
export const runWCET = (data) => (isStaticDemoMode() ? ok({ ...demoState.wcet[0], architecture: data.architecture || 'armv8' }) : api.post('/wcet', data));
export const getHilStatus = () => (isStaticDemoMode()
  ? ok({ hilEnabled: false, detected: false, mode: 'software_simulated', target: 'esp32c3', reason: 'Demo mode (software_simulated)' })
  : api.get('/wcet/hil/status'));
export const runHilCheck = (data) => (isStaticDemoMode()
  ? ok({ wcet: { ...demoState.wcet[0], mode: 'software_simulated', timingMethod: 'STATIC_HEURISTIC', hardwareAttestation: null }, fallbackReason: 'Demo mode (no physical USB board)' })
  : api.post('/wcet/hil', data));

export const getSettings = () => (isStaticDemoMode() ? ok(demoState.settings) : api.get('/settings'));
export const updateSettings = (data) => api.put('/settings', data);

export const generateReport = (data) => {
  if (!isStaticDemoMode()) return api.post('/reports/generate', data);
  return ok({
    meta: { generatedAt: new Date().toISOString(), template: data.template, airGapped: true },
    complianceStatus: 'PRE_CERTIFICATION_ARTIFACT',
    certificationDisclaimer: 'Pre-Certification Verification Artifact — Aligned with DO-178C / IEC 62304 / PCI-DSS workflows. Not a formally qualified certification tool.',
    project: demoState.projects[0],
    timingAndHardware: {
      mode: 'software_simulated',
      timingMethod: 'STATIC_HEURISTIC',
      staticHeuristicCycles: 3320,
      hilObservedMaxUs: null,
      hilObservedJitterUs: null,
      hardwareAttestation: null
    },
    summary: { totalFindings: demoState.findings.length, critical: 1, high: 1, open: 2 },
    mandates: ['CISA BOD 22-01', 'NSA Memory Safety', 'DoD DevSecOps'],
    findings: demoState.findings
  });
};
export const getAuditLogs = (params) => (isStaticDemoMode() ? ok([]) : api.get('/audit', { params }));

export default api;
