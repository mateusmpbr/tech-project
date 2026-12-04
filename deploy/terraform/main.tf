#
# Plataforma: cluster Kubernetes + stack de observabilidade.
# Os workloads da aplicação são aplicados depois via Kustomize (deploy/k8s).
#
#   1ª vez:  terraform apply -target=kind_cluster.this   (cria o cluster e o kubeconfig)
#   depois:  terraform apply                              (instala o resto)
#   (o alvo "make tf-apply" já faz as duas etapas)
#

locals {
  kubeconfig_path = var.create_kind_cluster ? abspath("${path.module}/.kube/${var.cluster_name}.config") : pathexpand(var.kubeconfig_path)
  kube_context    = var.create_kind_cluster ? "kind-${var.cluster_name}" : var.kube_context

  # nonsensitive: saber SE há chave não expõe a chave (e "count" não aceita valores sensíveis)
  newrelic_enabled       = nonsensitive(var.newrelic_license_key != "")
  newrelic_otlp_endpoint = var.newrelic_region == "EU" ? "https://otlp.eu01.nr-data.net" : "https://otlp.nr-data.net"

  prometheus_url = "http://kube-prometheus-stack-prometheus.${var.observability_namespace}.svc.cluster.local:9090"
}

# ------------------------------------------------------------------------------
# Cluster local (kind)
# ------------------------------------------------------------------------------
resource "kind_cluster" "this" {
  count = var.create_kind_cluster ? 1 : 0

  name            = var.cluster_name
  node_image      = var.kind_node_image
  kubeconfig_path = local.kubeconfig_path
  wait_for_ready  = true

  kind_config {
    kind        = "Cluster"
    api_version = "kind.x-k8s.io/v1alpha4"

    node {
      role = "control-plane"
    }
    node {
      role = "worker"
    }
  }
}

provider "kubernetes" {
  config_path    = local.kubeconfig_path
  config_context = local.kube_context != "" ? local.kube_context : null
}

provider "helm" {
  kubernetes {
    config_path    = local.kubeconfig_path
    config_context = local.kube_context != "" ? local.kube_context : null
  }
}

# ------------------------------------------------------------------------------
# Namespaces
# ------------------------------------------------------------------------------
resource "kubernetes_namespace" "observability" {
  metadata {
    name   = var.observability_namespace
    labels = { "app.kubernetes.io/part-of" = "tech-project" }
  }
  depends_on = [kind_cluster.this]
}

resource "kubernetes_namespace" "app" {
  metadata {
    name   = var.app_namespace
    labels = { "app.kubernetes.io/part-of" = "tech-project" }
  }
  depends_on = [kind_cluster.this]
}

# ------------------------------------------------------------------------------
# Prometheus + Alertmanager + Grafana (kube-prometheus-stack)
# ------------------------------------------------------------------------------
resource "helm_release" "kube_prometheus_stack" {
  name       = "kube-prometheus-stack"
  repository = "https://prometheus-community.github.io/helm-charts"
  chart      = "kube-prometheus-stack"
  version    = var.chart_versions.kube_prometheus_stack
  namespace  = kubernetes_namespace.observability.metadata[0].name
  timeout    = 900

  values = [templatefile("${path.module}/values/kube-prometheus-stack.yaml.tftpl", {
    observability_namespace = var.observability_namespace
    app_namespace           = var.app_namespace
  })]

  set_sensitive {
    name  = "grafana.adminPassword"
    value = var.grafana_admin_password
  }
}

# Dashboard da aplicação: o sidecar do Grafana carrega ConfigMaps com este label.
resource "kubernetes_config_map" "grafana_dashboard_orders" {
  metadata {
    name      = "grafana-dashboard-orders"
    namespace = kubernetes_namespace.observability.metadata[0].name
    labels    = { grafana_dashboard = "1" }
  }
  data = {
    "orders-overview.json" = file("${path.module}/../../observability/grafana/dashboards/orders-overview.json")
  }
}

# ------------------------------------------------------------------------------
# Grafana Loki (logs) e Grafana Tempo (traces)
# ------------------------------------------------------------------------------
resource "helm_release" "loki" {
  name       = "loki"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "loki"
  version    = var.chart_versions.loki
  namespace  = kubernetes_namespace.observability.metadata[0].name
  timeout    = 600
  values     = [file("${path.module}/values/loki.yaml")]
}

resource "helm_release" "tempo" {
  name       = "tempo"
  repository = "https://grafana.github.io/helm-charts"
  chart      = "tempo"
  version    = var.chart_versions.tempo
  namespace  = kubernetes_namespace.observability.metadata[0].name
  values = [templatefile("${path.module}/values/tempo.yaml.tftpl", {
    prometheus_url = local.prometheus_url
  })]

  depends_on = [helm_release.kube_prometheus_stack]
}

# ------------------------------------------------------------------------------
# New Relic
#  - Secret lido pelo OpenTelemetry Collector (deploy/k8s/observability):
#    com chave -> usa otel-collector-newrelic.yaml (APM, traces, logs, métricas)
#  - nri-bundle: infraestrutura do cluster (nós, pods, eventos, KSM)
# ------------------------------------------------------------------------------
resource "kubernetes_secret" "newrelic_credentials" {
  metadata {
    name      = "newrelic-credentials"
    namespace = kubernetes_namespace.app.metadata[0].name
  }
  data = {
    OTEL_COLLECTOR_CONFIG   = local.newrelic_enabled ? "otel-collector-newrelic.yaml" : "otel-collector.yaml"
    NEW_RELIC_LICENSE_KEY   = var.newrelic_license_key
    NEW_RELIC_OTLP_ENDPOINT = local.newrelic_otlp_endpoint
  }
}

resource "helm_release" "newrelic" {
  count = local.newrelic_enabled ? 1 : 0

  name             = "newrelic-bundle"
  repository       = "https://helm-charts.newrelic.com"
  chart            = "nri-bundle"
  version          = var.chart_versions.nri_bundle
  namespace        = "newrelic"
  create_namespace = true
  timeout          = 600
  values           = [file("${path.module}/values/newrelic.yaml")]

  set {
    name  = "global.cluster"
    value = var.cluster_name
  }
  set {
    name  = "global.nrStaging"
    value = "false"
  }
  set_sensitive {
    name  = "global.licenseKey"
    value = var.newrelic_license_key
  }

  depends_on = [kind_cluster.this]
}
