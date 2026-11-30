// Seed para os testes de carga, feito pela própria API (via gateway), para
// passar pelas mesmas validações da aplicação (CPF, unicidade, ids gerados pelo serviço).
//
//  1. cria LOGIN_USERS usuários de teste (loadtest.userN@healthsys.test, perfil ENFERMEIRO)
//     — usados nos cenários de login e no fluxo misto;
//  2. cadastra pacientes até a base ter SEED_PATIENTS registros (padrão 10.000).
//
// É idempotente: usuários já existentes são mantidos e só os pacientes que
// faltam para atingir o alvo são criados.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import {
  API, LOGIN_USERS, LOGIN_USER_PASSWORD, adminToken, authHeaders, createPatient, login, loginUserEmail,
} from '../scripts/lib/common.js';

const TARGET = parseInt(__ENV.SEED_PATIENTS || '10000', 10);
const CONCURRENCY = parseInt(__ENV.SEED_VUS || '20', 10);

export const options = {
  scenarios: {
    seed_patients: {
      executor: 'shared-iterations',
      vus: CONCURRENCY,
      iterations: TARGET,
      maxDuration: '30m',
    },
  },
  setupTimeout: '10m',
  thresholds: { 'checks{seed:patients}': ['rate>0.99'] },
};

export function setup() {
  const token = adminToken();
  const params = authHeaders(token);

  // 1. Usuários de teste (login primeiro: o user-service responde 500 para e-mail duplicado).
  let created = 0;
  for (let i = 1; i <= LOGIN_USERS; i++) {
    if (login(loginUserEmail(i), LOGIN_USER_PASSWORD, 'seed_user_check')) continue;
    params.tags = { name: 'seed_users_create' };
    const res = http.post(`${API}/users`, JSON.stringify({
      nome: `Usuário de Carga ${i}`,
      email: loginUserEmail(i),
      senha: LOGIN_USER_PASSWORD,
      perfil: 'ENFERMEIRO',
    }), params);
    if (check(res, { 'usuário de teste criado': (r) => r.status === 200 || r.status === 201 })) created++;
  }
  console.log(`seed: ${created} usuários de teste criados (${LOGIN_USERS - created} já existiam)`);

  // 2. Quantos pacientes faltam?
  params.tags = { name: 'seed_count' };
  const existing = http.get(`${API}/patients?page=0&size=1`, params).json('totalElements');
  const missing = Math.max(0, TARGET - existing);
  console.log(`seed: ${existing} pacientes na base; criando ${missing} para chegar a ${TARGET}`);
  return { token, missing };
}

export default function (data) {
  if (exec.scenario.iterationInTest >= data.missing) return;
  const res = createPatient(data.token, 'seed_patients_create');
  check(res, { 'paciente semeado': (r) => r.status === 201 }, { seed: 'patients' });
}

export function teardown(data) {
  const params = authHeaders(data.token);
  params.tags = { name: 'seed_count' };
  const total = http.get(`${API}/patients?page=0&size=1`, params).json('totalElements');
  console.log(`seed: base com ${total} pacientes`);
}
