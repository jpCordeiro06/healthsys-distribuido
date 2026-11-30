// Cenário 4 — Triagem (fluxo principal):
//   1. abre o prontuário do paciente (medical-record-service: MongoDB + gRPC);
//   2. cria a triagem com sintomas e classificação de risco
//      (triage-service: gRPC -> patient-service, Postgres, evento Kafka -> notification-service);
//   3. consulta as triagens do paciente;
//   4. finaliza o atendimento (PATCH status -> novo evento Kafka).
import http from 'k6/http';
import { check } from 'k6';
import {
  API, adminToken, authHeaders, buildOptions, collectPatientIds, collectTriageCatalog,
  makeSummary, pick, randInt, think,
} from './lib/common.js';

export const options = buildOptions('triage', [
  'records_get_by_patient', 'screenings_create', 'screenings_list_by_patient', 'screenings_update_status',
]);

export function setup() {
  const token = adminToken();
  const { ids } = collectPatientIds(token);
  const catalog = collectTriageCatalog(token);
  return Object.assign({ token, ids }, catalog);
}

function randomSymptoms(all) {
  const n = randInt(1, Math.min(3, all.length));
  const chosen = new Set();
  while (chosen.size < n) chosen.add(pick(all));
  return Array.from(chosen);
}

export default function (data) {
  const params = authHeaders(data.token);
  const patientId = pick(data.ids);

  params.tags = { name: 'records_get_by_patient' };
  const record = http.get(`${API}/medical-records/patient/${patientId}`, params);
  check(record, { 'prontuário: status 200': (r) => r.status === 200 });
  think();

  params.tags = { name: 'screenings_create' };
  const created = http.post(`${API}/screenings`, JSON.stringify({
    patientId,
    riskClassificationId: pick(data.riskIds),
    status: 'AGUARDANDO',
    notes: 'Triagem gerada pelo teste de carga (k6).',
    symptomIds: randomSymptoms(data.symptomIds),
  }), params);
  const ok = check(created, {
    'triagem: status 201': (r) => r.status === 201,
    'triagem: retorna id': (r) => r.status === 201 && !!r.json('id'),
  });
  think();

  params.tags = { name: 'screenings_list_by_patient' };
  const list = http.get(`${API}/screenings?patientId=${patientId}`, params);
  check(list, { 'triagens do paciente: status 200': (r) => r.status === 200 });

  if (ok) {
    params.tags = { name: 'screenings_update_status' };
    const updated = http.patch(`${API}/screenings/${created.json('id')}/status`,
      JSON.stringify({ status: 'ATENDIDO' }), params);
    check(updated, {
      'status: 200': (r) => r.status === 200,
      'status: ATENDIDO': (r) => r.status === 200 && r.json('status') === 'ATENDIDO',
    });
  }
  think();
}

export const handleSummary = makeSummary('triage');
