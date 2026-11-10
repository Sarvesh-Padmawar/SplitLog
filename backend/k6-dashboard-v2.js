import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';

const dashboardResponseTime = new Trend('dashboard_response_time', true);

let failLogs = 0; // top level = persists per VU across iterations

export const options = {
  stages: [
  { duration: '20s', target: 20 },
  { duration: '20s', target: 50 },
  { duration: '20s', target: 100 },
  { duration: '10s', target: 0 },
],
  thresholds: {
    checks: ['rate>0.99'],
    dashboard_response_time: ['p(95)<500'],
  },
};

// Log in once; the backend sets only an HttpOnly jwt cookie.
export function setup() {
  const res = http.post(
    `${BASE_URL}/api/auth/loginUser`,
    JSON.stringify({
      emailOrUsername: __ENV.K6_EMAIL,
      password: __ENV.K6_PASSWORD,
    }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  if (res.status !== 200) {
    throw new Error(`Login failed ${res.status}: ${String(res.body).substring(0, 300)}`);
  }

  const jwt = res.cookies.jwt && res.cookies.jwt[0] && res.cookies.jwt[0].value;
  if (!jwt) throw new Error('No jwt cookie in login response');

  console.log('Login OK, jwt cookie captured');
  return { jwt };
}

export default function (data) {
  const res = http.get(`${BASE_URL}/api/dashboard/summary`, {
    headers: { Cookie: `jwt=${data.jwt}` },
    tags: { name: 'GET /api/dashboard/summary' },
  });

  dashboardResponseTime.add(res.timings.duration);

  check(res, { 'dashboard returns HTTP 200': (r) => r.status === 200 });

  if (res.status !== 200 && failLogs < 3) {
    failLogs++;
    console.error(
      `FAIL vu=${__VU} iter=${__ITER} status=${res.status} ` +
      `error_code=${res.error_code} error="${res.error}" ` +
      `dur=${Math.round(res.timings.duration)}ms ` +
      `body=${String(res.body).substring(0, 120)}`
    );
  }

  sleep(1);
}