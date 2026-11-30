// Cenário 1 — Login: autenticação e geração de JWT (user-service via gateway).
// Cada iteração autentica um dos usuários de teste criados pelo seed.
import { check } from 'k6';
import exec from 'k6/execution';
import { buildOptions, login, loginUserEmail, LOGIN_USERS, LOGIN_USER_PASSWORD, makeSummary, think } from './lib/common.js';

export const options = buildOptions('login', ['auth_login']);

export function setup() {
  // Falha cedo se o seed de usuários ainda não foi executado.
  const token = login(loginUserEmail(1), LOGIN_USER_PASSWORD, 'setup_login');
  if (!token) throw new Error('Usuários de teste não encontrados. Rode o seed (load-tests/seed/seed.js) primeiro.');
}

export default function () {
  const idx = ((exec.scenario.iterationInTest + exec.vu.idInTest) % LOGIN_USERS) + 1;
  const token = login(loginUserEmail(idx), LOGIN_USER_PASSWORD);
  check(token, { 'login: JWT com 3 partes': (t) => !!t && t.split('.').length === 3 });
  think();
}

export const handleSummary = makeSummary('login');
