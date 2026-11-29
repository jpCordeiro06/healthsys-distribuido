# HealthSys no Kubernetes local (Minikube)

Este diretório contém manifests iniciais para o cluster local Minikube. O deploy usa imagens locais `healthsys/*:local`, construídas no ambiente de imagens do Minikube.

## Pré-requisitos

- Minikube iniciado com driver Docker.
- `kubectl` apontando para o contexto `minikube`.
- Chaves RSA do projeto em `secrets/private.pem` e `secrets/public.pem`.

## Construir imagens

Na raiz do repositório, execute no PowerShell:

```powershell
minikube image build -t healthsys/api-gateway:local -f infra/Dockerfile.api-gateway .
minikube image build -t healthsys/user-service:local -f infra/Dockerfile.user-service .
minikube image build -t healthsys/patient-service:local -f infra/Dockerfile.patient-service .
minikube image build -t healthsys/medical-record-service:local -f infra/Dockerfile.medical-record-service .
minikube image build -t healthsys/triage-service:local -f infra/Dockerfile.triage-service .
minikube image build -t healthsys/notification-service:local -f infra/Dockerfile.notification-service .
minikube image build -t healthsys/frontend:local -f infra/Dockerfile.frontend --build-arg VITE_API_BASE_URL=/api/v1 .
```

## Criar Secret

Confirme primeiro que as chaves existem. Na raiz do repositório:

```powershell
Test-Path .\secrets\private.pem
Test-Path .\secrets\public.pem
```

Depois crie o namespace e o Secret (senha local de desenvolvimento; troque se necessário):

```powershell
kubectl create namespace healthsys --dry-run=client -o yaml | kubectl apply -f -
kubectl create secret generic healthsys-secrets -n healthsys `
  --from-literal=POSTGRES_PASSWORD=healthsys `
  --from-file=healthsys.security.jwt.public-key=.\secrets/public.pem `
  --from-file=jwt-private-key=.\secrets/private.pem `
  --dry-run=client -o yaml | kubectl apply -f -
```

## Aplicar manifests

```powershell
kubectl apply -f .\k8s\healthsys.yaml
kubectl get pods -n healthsys -w
```

Em outro terminal, acompanhar:

```powershell
kubectl get deployments,services,pvc -n healthsys
kubectl get events -n healthsys --sort-by=.lastTimestamp
```

## Acesso local

Quando frontend e gateway estiverem Ready:

```powershell
kubectl port-forward service/frontend 3000:80 -n healthsys
```

Acesse http://localhost:3000.

## Observações

- Kafka está em configuração single-node KRaft, adequada para demonstração local, não para produção.
- PostgreSQL, MongoDB, Redis e Kafka usam PVCs para persistência local.
- As aplicações dependem das configurações e nomes de serviço definidos em `infra/docker-compose.prod.yml` e nos `application.yml`.
- O primeiro deploy pode apresentar reinícios enquanto bancos e Kafka inicializam; investigar logs antes de alterar configurações.
- Não aplicar este manifesto em cluster de produção sem revisão de segurança, backup, requests/limits e armazenamento.
