// Código compartilhado pelos cenários de carga do HealthSys.
// Todos os cenários falam apenas com o API Gateway (BASE_URL).
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import exec from 'k6/execution';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js';

// ---------------------------------------------------------------------------
// Configuração por variável de ambiente
// ---------------------------------------------------------------------------
export const GATEWAY_URL = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/+$/, '');
export const API = `${GATEWAY_URL}/api/v1`;
export const TEST_TYPE = (__ENV.TEST_TYPE || 'smoke').toLowerCase();

// Administrador criado pelo AdminSeeder do user-service.
export const ADMIN_EMAIL = __ENV.ADMIN_EMAIL || 'admin@healthsys.com';
export const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD || 'Admin@123';

// Usuários de teste criados pelo seed (load-tests/seed/seed.js).
export const LOGIN_USERS = parseInt(__ENV.LOGIN_USERS || '50', 10);
export const LOGIN_USER_PASSWORD = __ENV.LOGIN_USER_PASSWORD || 'LoadTest@123';
export const loginUserEmail = (i) => `loadtest.user${i}@healthsys.test`;

// Pausa entre iterações (simula o tempo de leitura do usuário). THINK_TIME=0 desliga.
const THINK_TIME = parseFloat(__ENV.THINK_TIME || '1');

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

// ---------------------------------------------------------------------------
// Perfis de carga (TEST_TYPE)
// ---------------------------------------------------------------------------
const VUS = parseInt(__ENV.VUS || '100', 10); // alvo do teste de carga
const STRESS_MAX = parseInt(__ENV.STRESS_MAX || '500', 10); // teto do estresse
const SPIKE_VUS = parseInt(__ENV.SPIKE_VUS || '300', 10); // tamanho do pico

function stressStages() {
  // Degraus de 100 VUs: sobe 1 min e sustenta 2 min em cada patamar.
  const stages = [];
  for (let target = 100; target <= STRESS_MAX; target += 100) {
    stages.push({ duration: '1m', target });
    stages.push({ duration: '2m', target });
  }
  stages.push({ duration: '1m', target: 0 });
  return stages;
}

export const PROFILES = {
  smoke: { executor: 'constant-vus', vus: parseInt(__ENV.SMOKE_VUS || '2', 10), duration: __ENV.DURATION || '30s' },
  load: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '1m', target: VUS }, // rampa
      { duration: __ENV.DURATION || '5m', target: VUS }, // sustentação
      { duration: '30s', target: 0 }, // descida
    ],
    gracefulRampDown: '30s',
  },
  stress: { executor: 'ramping-vus', startVUs: 0, stages: stressStages(), gracefulRampDown: '30s' },
  spike: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '30s', target: 10 }, // linha de base
      { duration: '1m', target: 10 },
      { duration: '10s', target: SPIKE_VUS }, // pico repentino
      { duration: '2m', target: SPIKE_VUS },
      { duration: '10s', target: 10 }, // recuperação
      { duration: '1m', target: 10 },
      { duration: '10s', target: 0 },
    ],
    gracefulRampDown: '30s',
  },
};

/**
 * Monta as options do k6 para um cenário.
 * @param {string} scenarioName nome do cenário (vira a tag `scenario`)
 * @param {string[]} endpoints nomes (tag `name`) das requisições do cenário;
 *   cada um ganha thresholds próprios para aparecer separado no resumo.
 */
export function buildOptions(scenarioName, endpoints) {
  const profile = PROFILES[TEST_TYPE];
  if (!profile) {
    throw new Error(`TEST_TYPE inválido: ${TEST_TYPE}. Use smoke, load, stress ou spike.`);
  }
  const thresholds = {
    // Critérios obrigatórios do projeto.
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  };
  for (const name of endpoints) {
    thresholds[`http_req_duration{name:${name}}`] = ['p(95)<2000'];
    thresholds[`http_req_failed{name:${name}}`] = ['rate<0.01'];
  }
  return {
    scenarios: { [scenarioName]: Object.assign({}, profile, { tags: { test_type: TEST_TYPE } }) },
    thresholds,
    summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
    setupTimeout: '5m',
    // Mantém o número de séries baixo no Prometheus: a URL varia (ids), a tag `name` não.
    systemTags: ['status', 'method', 'name', 'group', 'check', 'error', 'error_code', 'scenario', 'expected_response'],
  };
}

// ---------------------------------------------------------------------------
// HTTP e autenticação
// ---------------------------------------------------------------------------
export function authHeaders(token) {
  return { headers: Object.assign({ Authorization: `Bearer ${token}` }, JSON_HEADERS) };
}

/** POST /auth/login. Retorna o JWT ou null. */
export function login(email, senha, name = 'auth_login') {
  const res = http.post(`${API}/auth/login`, JSON.stringify({ email, senha }), {
    headers: JSON_HEADERS,
    tags: { name },
  });
  const ok = check(res, {
    'login: status 200': (r) => r.status === 200,
    'login: retorna accessToken': (r) => !!jsonField(r, 'accessToken'),
  });
  return ok ? jsonField(res, 'accessToken') : null;
}

/** Login do administrador para o setup(); aborta o teste se falhar. */
export function adminToken() {
  const token = login(ADMIN_EMAIL, ADMIN_PASSWORD, 'setup_login');
  if (!token) fail(`Não foi possível autenticar ${ADMIN_EMAIL} em ${API}/auth/login`);
  return token;
}

// Token por VU (cada VU é um "usuário" com sessão própria). O JWT vale 1h;
// renovamos com folga para testes longos.
let vuToken = null;
let vuTokenAt = 0;
export function vuUserToken() {
  if (!vuToken || Date.now() - vuTokenAt > 50 * 60 * 1000) {
    const idx = ((exec.vu.idInTest - 1) % LOGIN_USERS) + 1;
    vuToken = login(loginUserEmail(idx), LOGIN_USER_PASSWORD);
    vuTokenAt = Date.now();
  }
  return vuToken;
}

export function jsonField(res, path) {
  try {
    return res.json(path);
  } catch (e) {
    return undefined;
  }
}

/** Pausa aleatória em torno de THINK_TIME (±50%). */
export function think() {
  if (THINK_TIME > 0) sleep(THINK_TIME * (0.5 + Math.random()));
}

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ---------------------------------------------------------------------------
// Dados de teste
// ---------------------------------------------------------------------------
/** CPF válido (11 dígitos, com dígitos verificadores) gerado aleatoriamente. */
export function randomCpf() {
  let base;
  do {
    base = [];
    for (let i = 0; i < 9; i++) base.push(Math.floor(Math.random() * 10));
  } while (base.every((d) => d === base[0]));
  const digit = (nums) => {
    let sum = 0;
    for (let i = 0; i < nums.length; i++) sum += nums[i] * (nums.length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  base.push(digit(base));
  base.push(digit(base));
  return base.join('');
}

const FIRST = ['Ana', 'Bruno', 'Carla', 'Daniel', 'Eduarda', 'Felipe', 'Gabriela', 'Hugo', 'Isabela', 'João', 'Larissa', 'Marcos', 'Natália', 'Otávio', 'Paula', 'Rafael', 'Sofia', 'Tiago', 'Vitória', 'Yuri'];
const LAST = ['Silva', 'Santos', 'Oliveira', 'Souza', 'Rodrigues', 'Ferreira', 'Alves', 'Pereira', 'Lima', 'Gomes', 'Costa', 'Ribeiro', 'Martins', 'Carvalho', 'Araújo', 'Melo', 'Barbosa', 'Cardoso'];

export function randomPatient() {
  const year = randInt(1940, 2022);
  const month = String(randInt(1, 12)).padStart(2, '0');
  const day = String(randInt(1, 28)).padStart(2, '0');
  return {
    nome: `${pick(FIRST)} ${pick(LAST)} ${pick(LAST)}`,
    cpf: randomCpf(),
    dataNascimento: `${year}-${month}-${day}`,
    sexo: pick(['Feminino', 'Masculino']),
    telefone: `(85) 9${randInt(1000, 9999)}-${randInt(1000, 9999)}`,
  };
}

/**
 * Cadastra um paciente. Um CPF aleatório pode colidir com um já existente
 * (chance ~ pacientes/10^9); nesse caso o 409 é tratado como esperado e
 * tentamos uma única vez com outro CPF.
 */
export function createPatient(token, name = 'patients_create') {
  const params = authHeaders(token);
  params.tags = { name };
  params.responseCallback = http.expectedStatuses(201, 409);
  let res = http.post(`${API}/patients`, JSON.stringify(randomPatient()), params);
  if (res.status === 409) {
    res = http.post(`${API}/patients`, JSON.stringify(randomPatient()), params);
  }
  check(res, {
    'paciente: status 201': (r) => r.status === 201,
    'paciente: retorna id': (r) => !!jsonField(r, 'id'),
  });
  return res;
}

/** Coleta ids de pacientes existentes (usado no setup dos cenários). */
export function collectPatientIds(token, pages = 20, size = 100) {
  const ids = [];
  const params = authHeaders(token);
  params.tags = { name: 'setup_patients' };
  const first = http.get(`${API}/patients?page=0&size=${size}`, params);
  if (first.status !== 200) fail(`GET /patients retornou ${first.status}`);
  const totalPages = first.json('totalPages');
  const totalElements = first.json('totalElements');
  first.json('content').forEach((p) => ids.push(p.id));
  // Páginas espalhadas pela base inteira, não só as primeiras.
  for (let i = 1; i < Math.min(pages, totalPages); i++) {
    const page = Math.floor((i * totalPages) / pages);
    const res = http.get(`${API}/patients?page=${page}&size=${size}`, params);
    if (res.status === 200) res.json('content').forEach((p) => ids.push(p.id));
  }
  if (ids.length === 0) fail('Nenhum paciente cadastrado. Rode o seed antes (load-tests/seed/seed.js).');
  return { ids, totalElements };
}

/** Sintomas e classificações de risco ativos (semeados pelo triage-service). */
export function collectTriageCatalog(token) {
  const params = authHeaders(token);
  params.tags = { name: 'setup_catalog' };
  const symptoms = http.get(`${API}/symptoms?onlyActive=true`, params);
  const risks = http.get(`${API}/risk-classifications?onlyActive=true`, params);
  if (symptoms.status !== 200 || risks.status !== 200) {
    fail(`Catálogo de triagem indisponível (symptoms=${symptoms.status}, risk=${risks.status})`);
  }
  return {
    symptomIds: symptoms.json().map((s) => s.id),
    riskIds: risks.json().map((r) => r.id),
  };
}

// ---------------------------------------------------------------------------
// Resumo exportado (handleSummary)
// ---------------------------------------------------------------------------
/**
 * Gera results/<cenário>-<tipo>-<timestamp>.json e .txt, além do resumo no console.
 * RESULTS_DIR é /results dentro do container do k6.
 */
export function makeSummary(scenarioName) {
  return function handleSummary(data) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir = (__ENV.RESULTS_DIR || 'results').replace(/\/+$/, '');
    const base = `${dir}/${scenarioName}-${TEST_TYPE}-${stamp}`;
    const text = textSummary(data, { indent: ' ', enableColors: false });
    return {
      stdout: textSummary(data, { indent: ' ', enableColors: true }),
      [`${base}.json`]: JSON.stringify(data, null, 2),
      [`${base}.txt`]: text,
    };
  };
}
