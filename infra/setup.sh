#!/bin/bash
# Сервисный аккаунт, бакет, выход в интернет через NAT и группа безопасности для Data Proc.
set -euo pipefail
: "${FOLDER:?}" "${BUCKET:?}" "${NETWORK:?}" "${SUBNET:?}"

yc iam service-account create --name sa-lichess
# vpc.user, dataproc.user и iam.serviceAccounts.user нужны коннектору Spark в DataSphere
for role in dataproc.agent dataproc.provisioner dataproc.user storage.editor vpc.user iam.serviceAccounts.user; do
    yc resource-manager folder add-access-binding "$FOLDER" --role "$role" --service-account-name sa-lichess
done

yc storage bucket create --name "$BUCKET"

GATEWAY=$(yc vpc gateway create --name lichess-nat --jq .id)
yc vpc route-table create --name lichess-rt --network-name "$NETWORK" \
    --route destination=0.0.0.0/0,gateway-id="$GATEWAY"
yc vpc subnet update "$SUBNET" --route-table-name lichess-rt

# правила из документации Data Proc: весь трафик внутри группы, HTTPS к сервисам облака, NTP
yc vpc security-group create --name lichess-dataproc --network-name "$NETWORK" \
    --rule "direction=ingress,from-port=0,to-port=65535,protocol=any,predefined=self_security_group" \
    --rule "direction=egress,from-port=0,to-port=65535,protocol=any,predefined=self_security_group" \
    --rule "direction=egress,port=443,protocol=tcp,v4-cidrs=[0.0.0.0/0]" \
    --rule "direction=egress,port=123,protocol=udp,v4-cidrs=[0.0.0.0/0]"
