import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 20,
  duration: '15s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{endpoint:health}': ['p(95)<50']
  }
};

const BASE = __ENV.AEGIS_URL || 'http://127.0.0.1:5050/api';
const TOKEN = __ENV.AEGIS_TOKEN || '';
const PROJECT_ID = __ENV.AEGIS_PROJECT_ID || '';

export default function () {
  const healthRes = http.get(`${BASE}/health`, { tags: { endpoint: 'health' } });
  check(healthRes, { 'health is 200': (r) => r.status === 200 });

  if (TOKEN && PROJECT_ID) {
    const scanRes = http.post(
      `${BASE}/scans`,
      JSON.stringify({ projectId: PROJECT_ID, scope: 'full' }),
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${TOKEN}`
        }
      }
    );
    check(scanRes, { 'scan queued 201': (r) => r.status === 201 });
  }
  sleep(0.2);
}
