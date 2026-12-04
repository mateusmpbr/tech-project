#!/usr/bin/env bash
# Gera tráfego de exemplo no fluxo CQRS completo:
#   GraphQL (mutation) -> gRPC -> Event Store (Mongo) -> Kafka -> Projector -> read model (Mongo)
#                                                                         -> RabbitMQ -> Notification
# Uso: ./scripts/demo.sh [quantidade_de_pedidos] [url_graphql]
set -euo pipefail

N="${1:-10}"
URL="${2:-http://localhost:4000/graphql}"

gql() {
  curl -sS -X POST "$URL" -H 'content-type: application/json' --data "$1"
}

json_field() { # extrai um campo simples de um JSON sem depender de jq
  sed -n "s/.*\"$1\":\"\\([^\"]*\\)\".*/\\1/p"
}

for i in $(seq 1 "$N"); do
  customer="customer-$(( (RANDOM % 5) + 1 ))"
  qty=$(( (RANDOM % 3) + 1 ))
  price="$(( (RANDOM % 200) + 10 )).90"

  created=$(gql "{\"query\":\"mutation(\$in: CreateOrderInput!){ createOrder(input: \$in){ orderId version status } }\",\"variables\":{\"in\":{\"customerId\":\"$customer\",\"items\":[{\"sku\":\"SKU-$i\",\"quantity\":$qty,\"unitPrice\":$price},{\"sku\":\"FRETE\",\"quantity\":1,\"unitPrice\":19.9}]}}}")
  id=$(echo "$created" | json_field orderId)
  echo "pedido $i: $created"

  case $(( RANDOM % 4 )) in
    0) gql "{\"query\":\"mutation{ cancelOrder(id: \\\"$id\\\", reason: \\\"cliente desistiu\\\"){ status version } }\"}" ;;
    1) : ;; # fica como CREATED
    *) gql "{\"query\":\"mutation{ payOrder(id: \\\"$id\\\", paymentRef: \\\"pix-$i\\\"){ status version } }\"}" ;;
  esac
  echo
done

echo -e "\n--- Comando inválido (gera erro de domínio + span com erro) ---"
gql '{"query":"mutation{ payOrder(id: \"nao-existe\"){ status } }"}'

sleep 2
echo -e "\n\n--- Consulta ao read model (lado de leitura) ---"
gql '{"query":"{ orderStats { totalOrders revenue byStatus { status count } } orders(limit: 3) { id customerId status total version history { type version } } }"}'
echo
