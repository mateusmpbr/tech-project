# Tech Project: pedidos com CQRS e Event Sourcing

Projeto de exemplo que integra, num fluxo real e funcional, as seguintes ferramentas:

| Ferramenta | Onde / para quê |
|---|---|
| **CQRS** (+ Event Sourcing) | Escrita no `command-service` (Event Store) e leitura no `query-service` (read model projetado) |
| **gRPC** | API de comandos do `command-service` ([proto/order.proto](proto/order.proto)) |
| **GraphQL** | API pública do `query-service` (consultas + mutations que viram comandos gRPC) |
| **MongoDB** | Event Store (`orders_write.events`) e read model (`orders_read.orders_view`) |
| **Kafka** + **provectus/kafka-ui** | Barramento de eventos de domínio (`orders.events`), visualizado no Kafka UI |
| **RabbitMQ** | Notificações de integração (exchange topic, quorum queue, retry e DLQ) |
| **OpenTelemetry** | SDK Node com auto-instrumentação (gRPC, HTTP, GraphQL, MongoDB, KafkaJS, amqplib, Pino) e Collector |
| **Prometheus** | Métricas da aplicação, do RabbitMQ, do Collector e as geradas pelo Tempo, com regras de alerta |
| **Grafana** + **Tempo** + **Loki** | Dashboards, traces distribuídos e logs, correlacionados (métrica → trace → logs) |
| **ELK + Beats** | Filebeat (logs) e Heartbeat (uptime) → Elasticsearch → Kibana |
| **New Relic** | Traces, métricas e logs via OTLP (Collector) e integração de cluster (`nri-bundle`) |
| **SonarQube** | Análise estática e cobertura (`sonar-project.properties`, CI e servidor local) |
| **Kubernetes** | Manifests Kustomize: StatefulSets, HPA, probes, ServiceMonitors e Filebeat DaemonSet |
| **Terraform** | Cria o cluster (kind) e instala Prometheus, Grafana, Loki, Tempo e New Relic via Helm |

## Arquitetura

```
                    ┌──────────────────────── LADO DE ESCRITA ────────────────────────┐
 cliente ──GraphQL──▶ query-service ──gRPC──▶ command-service ──append──▶ MongoDB (Event Store)
   ▲                   │  (mutations)          │ decide/evolve (aggregate Order)
   │                   │                       └──publish──▶ Kafka  topic "orders.events"
   │                   │                                        │  (key = orderId → ordem garantida)
   │                   │          ┌──────── LADO DE LEITURA ────┼───────────────────────────┐
   └────── queries ────┴──▶ MongoDB (read model) ◀──projeta── projector-service
                                                                │
                                                     RabbitMQ exchange "notifications"
                                                                │ order.created / order.paid / order.cancelled
                                                                ▼
                                                     notification-service ──(falha 3x)──▶ DLQ

 Telemetria: serviços ──OTLP──▶ OTel Collector ──▶ Tempo (traces) ──remote write──▶ Prometheus
                                               ├─▶ Prometheus (métricas)          ▲
                                               ├─▶ Loki (logs com trace_id)        │
                                               └─▶ New Relic (opcional)      Grafana lê os três
             stdout/arquivo JSON ──▶ Filebeat ──▶ Elasticsearch ◀── Heartbeat;  Kibana
```

**Fluxo de um pedido:** `createOrder` (GraphQL) → `CreateOrder` (gRPC) → o aggregate é reconstruído a partir dos eventos e as regras são validadas → `OrderCreated` é gravado no Event Store com concorrência otimista (índice único `aggregateId + version`) → publicado no Kafka → o projector atualiza o read model (idempotente: só aplica `version = atual + 1`) → publica no RabbitMQ → o notification-service "envia o e-mail". Um único **trace** cobre todo o caminho, inclusive Kafka e RabbitMQ, porque o contexto W3C viaja nos headers das mensagens.

### Estrutura

```
proto/                    contrato gRPC
libs/shared/              bootstrap do OpenTelemetry, logger (Pino), shutdown gracioso
services/
  command-service/        gRPC + domínio (decider) + Event Store + producer Kafka  [testes]
  query-service/          GraphQL (graphql-yoga) + cliente gRPC
  projector-service/      consumer Kafka → read model → RabbitMQ                    [testes]
  notification-service/   consumer RabbitMQ com DLQ
observability/            configs: otel-collector, prometheus, grafana, tempo, loki, elk, rabbitmq
deploy/k8s/               manifests Kustomize
deploy/terraform/         cluster kind + Helm (kube-prometheus-stack, loki, tempo, nri-bundle)
scripts/demo.sh           gera tráfego de exemplo
```

## Rodando localmente (Docker Compose)

Pré-requisitos: Docker com Compose v2, Node 22+ (só para os testes) e cerca de 6 GB de RAM livres para a stack completa.

```bash
cp .env.example .env
make up          # app, Kafka, RabbitMQ, Mongo, OTel, Prometheus, Grafana, Tempo e Loki
make demo        # cria/paga/cancela pedidos via GraphQL
make up-all      # adiciona ELK + Beats (profile "elk") e SonarQube (profile "quality")
```

| UI | URL |
|---|---|
| GraphQL (GraphiQL) | http://localhost:4000/graphql |
| Grafana (dashboard "Orders — CQRS overview") | http://localhost:3000 |
| Prometheus | http://localhost:9090 |
| Kafka UI | http://localhost:8080 |
| RabbitMQ (app / app) | http://localhost:15672 |
| Kibana (profile elk) | http://localhost:5601 |
| SonarQube (profile quality, admin / admin) | http://localhost:9000 |

### Exemplos de GraphQL

```graphql
mutation {
  createOrder(input: { customerId: "c-1", items: [{ sku: "BOOK", quantity: 2, unitPrice: 39.9 }] }) {
    orderId version status
  }
}

mutation { payOrder(id: "<orderId>", paymentRef: "pix-123") { status version } }

query {
  orders(status: PAID, limit: 5) { id customerId total status history { type version at } }
  orderStats { totalOrders revenue byStatus { status count } }
}
```

> A leitura é **eventualmente consistente**: a mutation devolve a `version` do aggregate. Quando `order(id).version` atingir esse valor, a projeção está em dia. O atraso aparece na métrica `projector_event_lag_seconds`.

### Roteiro de observabilidade

1. **Grafana → Dashboards → Tech Project → Orders — CQRS overview**: comandos, latência p50/p95/p99, eventos projetados, notificações, filas do RabbitMQ, service graph e logs.
2. **Grafana → Explore → Tempo → Service Graph**: `user → query-service → command-service → projector-service → notification-service`.
3. Abra um trace e clique em **Logs for this span**: o Loki mostra os logs com o mesmo `trace_id`. No Loki, o campo `trace_id` tem um link de volta para o trace.
4. **Kibana → Discover** (data view `filebeat-*`): os mesmos logs estruturados em `app.*`, com `trace.id`. Em **Uptime**, os monitores do Heartbeat.
5. **Kafka UI**: tópico `orders.events` (3 partições, chave = orderId) e o consumer group `orders-projector`.
6. **RabbitMQ**: exchange `notifications`, fila `notifications.email` (quorum) e `notifications.email.dlq`. Por padrão, `SIMULATED_FAILURE_RATE=0.05` faz alguns envios falharem para exercitar o retry e a DLQ.

### New Relic

```bash
# .env
NEW_RELIC_LICENSE_KEY=<sua ingest license key>
OTEL_COLLECTOR_CONFIG=otel-collector-newrelic.yaml
docker compose up -d otel-collector
```

O Collector passa a enviar traces, métricas (convertidas para delta) e logs também para o New Relic, sem mudar nada nos serviços. No Kubernetes, basta passar `newrelic_license_key` ao Terraform: ele cria o Secret que troca a config do Collector e instala o `nri-bundle` (nós, pods, eventos e kube-state-metrics).

### SonarQube

```bash
docker compose --profile quality up -d sonarqube   # aguarde ~1-2 min
# http://localhost:9000 → login admin/admin → My Account → Security → gere um token
SONAR_TOKEN=<token> make sonar                     # roda os testes (lcov) e o scanner
```

No CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)), o scan e o quality gate rodam quando os secrets `SONAR_TOKEN` e `SONAR_HOST_URL` estão configurados. A análise cobre o código Node.js, a cobertura de testes e também a infraestrutura como código (Terraform, manifests Kubernetes e Dockerfile).

## Kubernetes + Terraform

Pré-requisitos: `terraform`, `kubectl`, `kind` e Docker.

```bash
cp deploy/terraform/example.tfvars deploy/terraform/terraform.tfvars   # opcional (New Relic etc.)
make tf-apply          # cluster kind + namespaces + kube-prometheus-stack + Loki + Tempo (+ New Relic)
export KUBECONFIG=$PWD/deploy/terraform/.kube/tech-project.config
make k8s-images        # build das 4 imagens e "kind load"
make k8s-deploy        # Kustomize: Mongo, Kafka, Kafka UI, RabbitMQ, apps, OTel Collector e ELK
make k8s-port-forward  # Grafana :3000 (admin/admin), GraphQL :4000, Kafka UI :8080, ...
make demo
```

Responsabilidades:

- **Terraform (plataforma):** cluster, namespaces, Prometheus/Alertmanager/Grafana (datasources Tempo/Loki/Elasticsearch e dashboard via ConfigMap), Loki, Tempo com metrics-generator e New Relic.
- **Kustomize (workloads):** dados e mensageria, os 4 serviços (probes, `securityContext` restritivo, HPA no query-service), OTel Collector (mesmos arquivos de config do Compose), ServiceMonitors, PrometheusRule e ELK (Filebeat como DaemonSet lendo `/var/log/containers`).
- O Service do `command-service` é **headless**, e o cliente gRPC usa `round_robin`. Sem isso, a conexão HTTP/2 persistente ficaria presa em um único pod.
- Para um cluster existente (EKS, GKE, AKS): `create_kind_cluster = false` e `kube_context = "..."`.

## Testes

```bash
npm install
npm test     # node:test, 19 testes de domínio, command handler e projeção; gera coverage/lcov.info
```

## Simplificações (é um exemplo)

- **Outbox:** gravar no Event Store e publicar no Kafka não é atômico. Em produção, use o padrão *Transactional Outbox* (ou Change Streams do MongoDB) para não perder eventos se o processo cair entre as duas operações.
- Kafka, MongoDB, RabbitMQ e Elasticsearch rodam como instância única e sem autenticação/TLS. Em produção, use operadores (Strimzi, ECK, RabbitMQ Cluster Operator) ou serviços gerenciados, e mantenha os segredos fora do Git (External Secrets, Vault).
- KafkaJS não suporta Kafka 4.x, por isso o broker está fixado em 3.9. Para Kafka 4, use `@confluentinc/kafka-javascript`.
- O e-mail é simulado. Os arquivos de log em `/var/log/app` (usados pelo Filebeat no Compose) não têm rotação.
