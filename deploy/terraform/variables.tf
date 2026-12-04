variable "cluster_name" {
  description = "Nome do cluster Kubernetes (também usado como nome do cluster no New Relic)."
  type        = string
  default     = "tech-project"
}

variable "create_kind_cluster" {
  description = "Cria um cluster local com kind. Use false para instalar em um cluster existente (EKS, GKE, AKS...)."
  type        = bool
  default     = true
}

variable "kind_node_image" {
  description = "Imagem dos nós do kind (define a versão do Kubernetes)."
  type        = string
  default     = "kindest/node:v1.33.1"
}

variable "kubeconfig_path" {
  description = "Kubeconfig de um cluster existente (usado quando create_kind_cluster = false)."
  type        = string
  default     = "~/.kube/config"
}

variable "kube_context" {
  description = "Contexto do kubeconfig (usado quando create_kind_cluster = false). Vazio = contexto atual."
  type        = string
  default     = ""
}

variable "app_namespace" {
  description = "Namespace dos workloads da aplicação (deve bater com deploy/k8s/kustomization.yaml)."
  type        = string
  default     = "tech-project"
}

variable "observability_namespace" {
  description = "Namespace da stack de observabilidade."
  type        = string
  default     = "observability"
}

variable "grafana_admin_password" {
  description = "Senha do admin do Grafana."
  type        = string
  default     = "admin"
  sensitive   = true
}

# --- New Relic -----------------------------------------------------------------

variable "newrelic_license_key" {
  description = "License key (INGEST - LICENSE) do New Relic. Vazio desativa toda a integração."
  type        = string
  default     = ""
  sensitive   = true
}

variable "newrelic_region" {
  description = "Região da conta New Relic: US ou EU."
  type        = string
  default     = "US"

  validation {
    condition     = contains(["US", "EU"], var.newrelic_region)
    error_message = "newrelic_region deve ser US ou EU."
  }
}

# --- Versões dos charts (fixadas para builds reprodutíveis) ---------------------

variable "chart_versions" {
  description = "Versões dos Helm charts."
  type = object({
    kube_prometheus_stack = string
    loki                  = string
    tempo                 = string
    nri_bundle            = string
  })
  default = {
    kube_prometheus_stack = "94.4.1"
    loki                  = "7.7.0"
    tempo                 = "1.24.4"
    nri_bundle            = "8.0.40"
  }
}
