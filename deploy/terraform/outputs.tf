output "kubeconfig_path" {
  description = "Kubeconfig do cluster. Ex.: export KUBECONFIG=$(terraform output -raw kubeconfig_path)"
  value       = local.kubeconfig_path
}

output "kube_context" {
  value = local.kube_context
}

output "newrelic_enabled" {
  value = local.newrelic_enabled
}

output "next_steps" {
  value = <<-EOT
    export KUBECONFIG=${local.kubeconfig_path}
    make k8s-images k8s-deploy   # carrega as imagens no kind e aplica deploy/k8s
    make k8s-port-forward        # Grafana :3000, GraphQL :4000, Kafka UI :8080, RabbitMQ :15672, Kibana :5601
  EOT
}
