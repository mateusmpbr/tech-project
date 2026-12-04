SHELL := /bin/bash
SERVICES := command-service query-service projector-service notification-service
TF_DIR := deploy/terraform
K8S_NS := tech-project
OBS_NS := observability
KIND_CLUSTER ?= tech-project
export KUBECONFIG ?= $(CURDIR)/$(TF_DIR)/.kube/$(KIND_CLUSTER).config

.DEFAULT_GOAL := help

help: ## Lista os comandos
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

# --- Desenvolvimento --------------------------------------------------------
install: ## Instala dependências (npm workspaces)
	npm install

test: ## Testes unitários + cobertura (coverage/lcov.info)
	npm test

# --- Docker Compose ---------------------------------------------------------
up: ## Sobe app + Kafka/RabbitMQ/Mongo + OTel/Prometheus/Grafana/Tempo/Loki
	docker compose up -d --build

up-all: ## Sobe tudo, incluindo ELK + Beats e SonarQube
	docker compose --profile elk --profile quality up -d --build

down: ## Para tudo (mantém volumes)
	docker compose --profile elk --profile quality down

clean: ## Para tudo e apaga os volumes
	docker compose --profile elk --profile quality down -v

logs: ## Logs dos serviços da aplicação
	docker compose logs -f $(SERVICES)

demo: ## Gera tráfego de exemplo via GraphQL (N=20)
	./scripts/demo.sh $${N:-20}

# --- Qualidade --------------------------------------------------------------
sonar: test ## Análise no SonarQube local (requer SONAR_TOKEN; veja o README)
	@test -n "$$SONAR_TOKEN" || (echo "Defina SONAR_TOKEN (gere em http://localhost:9000)"; exit 1)
	docker run --rm --network tech-project_default \
	  -e SONAR_HOST_URL=http://sonarqube:9000 -e SONAR_TOKEN=$$SONAR_TOKEN \
	  -v "$(CURDIR):/usr/src" sonarsource/sonar-scanner-cli

# --- Terraform + Kubernetes -------------------------------------------------
tf-init: ## terraform init
	terraform -chdir=$(TF_DIR) init

tf-apply: tf-init ## Cria o cluster kind e instala a stack de observabilidade
	terraform -chdir=$(TF_DIR) apply -target=kind_cluster.this -auto-approve
	terraform -chdir=$(TF_DIR) apply -auto-approve

tf-destroy: ## Destroi o cluster e tudo que o Terraform criou
	terraform -chdir=$(TF_DIR) destroy -auto-approve

k8s-images: ## Builda as imagens e carrega no kind
	@for s in $(SERVICES); do \
	  docker build --build-arg SERVICE=$$s -t tech-project/$$s:local . && \
	  kind load docker-image tech-project/$$s:local --name $(KIND_CLUSTER); \
	done

k8s-render: ## Renderiza os manifests (Kustomize) sem aplicar
	kubectl kustomize --load-restrictor=LoadRestrictionsNone deploy/k8s

k8s-deploy: ## Aplica os manifests no cluster
	kubectl kustomize --load-restrictor=LoadRestrictionsNone deploy/k8s | kubectl apply -f -
	kubectl -n $(K8S_NS) rollout status deploy/query-service --timeout=300s

k8s-port-forward: ## Expõe Grafana, GraphQL, Kafka UI, RabbitMQ e Kibana em localhost
	@trap 'kill 0' EXIT; \
	kubectl -n $(OBS_NS) port-forward svc/kube-prometheus-stack-grafana 3000:80 & \
	kubectl -n $(OBS_NS) port-forward svc/kube-prometheus-stack-prometheus 9090:9090 & \
	kubectl -n $(K8S_NS) port-forward svc/query-service 4000:4000 & \
	kubectl -n $(K8S_NS) port-forward svc/kafka-ui 8080:8080 & \
	kubectl -n $(K8S_NS) port-forward svc/rabbitmq 15672:15672 & \
	kubectl -n $(K8S_NS) port-forward svc/kibana 5601:5601 & \
	wait

.PHONY: help install test up up-all down clean logs demo sonar tf-init tf-apply tf-destroy k8s-images k8s-render k8s-deploy k8s-port-forward
