# cp example.tfvars terraform.tfvars  (terraform.tfvars está no .gitignore)
cluster_name        = "tech-project"
create_kind_cluster = true

# Opcional: habilita New Relic (OTLP via Collector + nri-bundle)
# newrelic_license_key = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxNRAL"
# newrelic_region      = "US"

# Para um cluster existente (EKS/GKE/AKS):
# create_kind_cluster = false
# kubeconfig_path     = "~/.kube/config"
# kube_context        = "my-cluster"
