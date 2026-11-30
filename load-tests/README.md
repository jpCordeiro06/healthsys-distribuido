# Testes de carga — HealthSys Distribuído

Testes de desempenho e escalabilidade com [k6](https://grafana.com/docs/k6/latest/),
executado via Docker (não precisa instalar nada além do Docker). Todas as
requisições passam pelo **API Gateway**. As métricas do k6 são enviadas ao
Prometheus do projeto (remote write) e acompanhadas em tempo real no Grafana,
junto com CPU/memória dos containers (cAdvisor) e métricas das JVMs (actuator).

Critérios de aceite (thresholds — o k6 sai com código ≠ 0 se falharem):

| Métrica | Limite |
| --- | --- |
| `http_req_duration` p(95) | < 2000 ms (global e por endpoint) |
| `http_req_failed` | < 1% (global e por endpoint) |
| `checks` | > 99% |

## Estrutura

```text
load-tests/
├── docker-compose.loadtest.yml  # Prometheus (remote write), Grafana, cAdvisor e k6
├── scripts/
│   ├── lib/common.js            # base URL, login/token, perfis, thresholds, CPF, handleSummary
│   ├── login.js                 # 1. Login (JWT)
│   ├── patients-read.js         # 2. Listagem paginada + consulta por id (Redis)
│   ├── patients-write.js        # 3. Cadastro de paciente
│   ├── triage.js                # 4. Prontuário + triagem + status (gRPC, Kafka)
│   └── mixed.js                 # 5. Fluxo misto 70% leitura / 30% escrita
├── seed/seed.js                 # ~10.000 pacientes + 50 usuários de teste
└── results/                     # resumos exportados (JSON + texto) de cada execução
```

## Cenários

| # | Script | Endpoints (tag `name`) | O que exercita |
| --- | --- | --- | --- |
| 1 | `login.js` | `auth_login` | `POST /auth/login` — BCrypt + assinatura RS256 do JWT |
| 2 | `patients-read.js` | `patients_list`, `patients_get_by_id` | Listagem paginada em páginas aleatórias (Postgres) e consulta por id (`@Cacheable` no Redis) |
| 3 | `patients-write.js` | `patients_create` | Validação de CPF + escrita no Postgres |
| 4 | `triage.js` | `records_get_by_patient`, `screenings_create`, `screenings_list_by_patient`, `screenings_update_status` | Prontuário (MongoDB + gRPC), triagem (gRPC → patient-service, Postgres, evento Kafka → notification-service) |
| 5 | `mixed.js` | todos acima | Cada VU faz login com a própria conta e sorteia ações: 70% leitura, 30% escrita |

## Tipos de teste (`TEST_TYPE`)

| Tipo | Perfil | Objetivo |
| --- | --- | --- |
| `smoke` | 2 VUs por 30 s | Validar scripts e ambiente |
| `load` | rampa 1 min → `VUS` (100), sustenta `DURATION` (5 min), desce 30 s | Desempenho em uso normal |
| `stress` | degraus de +100 VUs (1 min de rampa + 2 min) até `STRESS_MAX` (500) | Encontrar o ponto de degradação |
| `spike` | 10 VUs → salto para `SPIKE_VUS` (300) em 10 s, 2 min, volta a 10 | Pico repentino (ex.: todos logando ao mesmo tempo) |

Variáveis opcionais: `VUS`, `DURATION`, `STRESS_MAX`, `SPIKE_VUS`, `SMOKE_VUS`,
`THINK_TIME` (pausa média entre ações, padrão 1 s; `0` desliga), `BASE_URL`,
`LOGIN_USERS`, `SEED_PATIENTS`, `SEED_VUS`.

## Como executar

Pré-requisitos (uma vez): `infra/.env` (copie de `infra/.env.example`) e as chaves
`secrets/private.pem`/`public.pem` — veja o [README do infra](../infra/README.md).

Todos os comandos abaixo são executados **na raiz do repositório**. Para encurtar,
defina um alias do compose:

```powershell
# PowerShell
function lt { docker compose -f infra/docker-compose.prod.yml -f load-tests/docker-compose.loadtest.yml @args }
```

```bash
# bash
alias lt='docker compose -f infra/docker-compose.prod.yml -f load-tests/docker-compose.loadtest.yml'
```

> Para usar o ambiente de desenvolvimento troque `infra/docker-compose.prod.yml` por
> `infra/docker-compose.yml`. Os números oficiais devem vir do ambiente de produção:
> no de dev o Gradle/DevTools concorre por CPU com os serviços.

1. **Subir o ambiente** (aplicação + Prometheus + Grafana + cAdvisor):

   ```powershell
   lt up -d --build
   ```

   Aguarde os serviços Java iniciarem (`lt logs -f api-gateway user-service`).

2. **Popular o banco** (idempotente — só cria o que falta):

   ```powershell
   lt run --rm k6 run seed/seed.js
   ```

3. **Rodar um cenário** — escolha o script e o tipo:

   ```powershell
   lt run --rm -e TEST_TYPE=smoke  k6 run scripts/login.js
   lt run --rm -e TEST_TYPE=load   k6 run scripts/patients-read.js
   lt run --rm -e TEST_TYPE=stress k6 run scripts/mixed.js
   lt run --rm -e TEST_TYPE=spike  k6 run scripts/login.js
   lt run --rm -e TEST_TYPE=load -e VUS=200 -e DURATION=10m k6 run scripts/triage.js
   ```

   Use `--tag testid=<nome>` para identificar a execução no Grafana:
   `lt run --rm -e TEST_TYPE=load k6 run --tag testid=load-mixed scripts/mixed.js`.

4. **Resultados**: cada execução grava `results/<cenário>-<tipo>-<data>.json`
   (dados completos do `handleSummary`) e `.txt` (resumo legível).
   O código de saída do k6 é `99` quando algum threshold falha.

5. **Acompanhar em tempo real**: Grafana em <http://localhost:3001> (admin/admin),
   pasta *HealthSys* → **HealthSys - Teste de carga (k6)**. Prometheus em
   <http://localhost:9090>, cAdvisor em <http://localhost:8089>.

6. **Escalabilidade horizontal** (opcional) — compare 1 vs. 2 réplicas do
   patient-service (o único sem `container_name`/porta fixa no compose de produção):

   ```powershell
   lt up -d --scale patient-service=2
   lt run --rm -e TEST_TYPE=load k6 run scripts/patients-read.js
   lt up -d --scale patient-service=1
   ```

7. **Encerrar**: `lt down` (mantém os volumes; `lt down -v` apaga os dados).

## Observações sobre a aplicação

- O cache Redis só cobre `GET /patients/{id}`; a listagem paginada vai sempre ao Postgres.
- O cadastro de paciente não publica evento no Kafka (não há produtor do tópico
  `pacientes.cadastrado`); o caminho com Kafka é coberto pelo cenário de triagem.
- `POST /auth/login` com credenciais inválidas responde **500** (o user-service não tem
  handler para `IllegalArgumentException`). Por isso o seed testa o login antes de criar
  os usuários de teste.
- `GET /screenings` sem filtro retorna todas as triagens sem paginação; os cenários
  sempre filtram por `patientId`.
