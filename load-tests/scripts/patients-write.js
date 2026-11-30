// Cenário 3 — Cadastro de paciente: validação de CPF + escrita no Postgres.
// Obs.: hoje o patient-service NÃO publica evento no Kafka ao cadastrar
// (não há produtor para o tópico pacientes.cadastrado); o caminho com Kafka
// é exercitado no cenário de triagem.
import { adminToken, buildOptions, createPatient, makeSummary, think } from './lib/common.js';

export const options = buildOptions('patients_write', ['patients_create']);

export function setup() {
  return { token: adminToken() };
}

export default function (data) {
  createPatient(data.token);
  think();
}

export const handleSummary = makeSummary('patients-write');
