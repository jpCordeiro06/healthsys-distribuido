// Cenário 5 — Fluxo misto (~70% leitura / 30% escrita), simulando uso real.
// Cada VU é um usuário que faz login com a própria conta (na primeira iteração)
// e depois executa ações sorteadas conforme os pesos abaixo.
import http from 'k6/http';
import { check } from 'k6';
import {
  API, adminToken, authHeaders, buildOptions, collectPatientIds, collectTriageCatalog,
  createPatient, makeSummary, pick, randInt, think, vuUserToken,
} from './lib/common.js';

const ACTIONS = [
  // leitura (70%)
  { weight: 30, name: 'patients_list', run: listPatients },
  { weight: 20, name: 'patients_get_by_id', run: getPatient },
  { weight: 10, name: 'screenings_list_by_patient', run: listScreenings },
  { weight: 10, name: 'records_get_by_patient', run: getRecord },
  // escrita (30%)
  { weight: 15, name: 'patients_create', run: (data, token) => createPatient(token) },
  { weight: 15, name: 'screenings_create', run: createScreening },
];
const TOTAL_WEIGHT = ACTIONS.reduce((sum, a) => sum + a.weight, 0);

export const options = buildOptions('mixed', ['auth_login'].concat(ACTIONS.map((a) => a.name)));

export function setup() {
  const token = adminToken();
  const { ids, totalElements } = collectPatientIds(token);
  return Object.assign({ ids, pages: Math.max(1, Math.ceil(totalElements / 20)) }, collectTriageCatalog(token));
}

function params(token, name) {
  const p = authHeaders(token);
  p.tags = { name };
  return p;
}

function listPatients(data, token) {
  const res = http.get(`${API}/patients?page=${randInt(0, data.pages - 1)}&size=20`, params(token, 'patients_list'));
  check(res, { 'lista: status 200': (r) => r.status === 200 });
}

function getPatient(data, token) {
  const res = http.get(`${API}/patients/${pick(data.ids)}`, params(token, 'patients_get_by_id'));
  check(res, { 'paciente: status 200': (r) => r.status === 200 });
}

function listScreenings(data, token) {
  const res = http.get(`${API}/screenings?patientId=${pick(data.ids)}`, params(token, 'screenings_list_by_patient'));
  check(res, { 'triagens do paciente: status 200': (r) => r.status === 200 });
}

function getRecord(data, token) {
  const res = http.get(`${API}/medical-records/patient/${pick(data.ids)}`, params(token, 'records_get_by_patient'));
  check(res, { 'prontuário: status 200': (r) => r.status === 200 });
}

function createScreening(data, token) {
  const res = http.post(`${API}/screenings`, JSON.stringify({
    patientId: pick(data.ids),
    riskClassificationId: pick(data.riskIds),
    status: 'AGUARDANDO',
    notes: 'Triagem gerada pelo teste de carga (k6).',
    symptomIds: [pick(data.symptomIds)],
  }), params(token, 'screenings_create'));
  check(res, { 'triagem: status 201': (r) => r.status === 201 });
}

export default function (data) {
  const token = vuUserToken();
  if (!token) {
    think();
    return;
  }
  let roll = Math.random() * TOTAL_WEIGHT;
  const action = ACTIONS.find((a) => (roll -= a.weight) < 0) || ACTIONS[0];
  action.run(data, token);
  think();
}

export const handleSummary = makeSummary('mixed');
