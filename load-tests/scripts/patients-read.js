// Cenário 2 — Leitura de pacientes.
// - patients_list: listagem paginada (Postgres, sem cache) em páginas aleatórias da base;
// - patients_get_by_id: consulta por id (@Cacheable no Redis; o conjunto de ids
//   é limitado, então após o primeiro acesso a maior parte vem do cache).
import http from 'k6/http';
import { check } from 'k6';
import { API, adminToken, authHeaders, buildOptions, collectPatientIds, makeSummary, pick, randInt, think } from './lib/common.js';

export const options = buildOptions('patients_read', ['patients_list', 'patients_get_by_id']);

const PAGE_SIZE = 20;

export function setup() {
  const token = adminToken();
  const { ids, totalElements } = collectPatientIds(token);
  console.log(`patients-read: ${totalElements} pacientes na base, ${ids.length} ids no conjunto de consulta`);
  return { token, ids, pages: Math.max(1, Math.ceil(totalElements / PAGE_SIZE)) };
}

export default function (data) {
  const params = authHeaders(data.token);

  params.tags = { name: 'patients_list' };
  const list = http.get(`${API}/patients?page=${randInt(0, data.pages - 1)}&size=${PAGE_SIZE}`, params);
  check(list, {
    'lista: status 200': (r) => r.status === 200,
    'lista: retorna content': (r) => r.status === 200 && Array.isArray(r.json('content')),
  });
  think();

  params.tags = { name: 'patients_get_by_id' };
  for (let i = 0; i < 2; i++) {
    const res = http.get(`${API}/patients/${pick(data.ids)}`, params);
    check(res, {
      'paciente: status 200': (r) => r.status === 200,
      'paciente: retorna cpf': (r) => r.status === 200 && !!r.json('cpf'),
    });
  }
  think();
}

export const handleSummary = makeSummary('patients-read');
