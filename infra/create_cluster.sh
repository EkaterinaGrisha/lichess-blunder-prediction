#!/bin/bash
set -euo pipefail
: "${BUCKET:?}" "${SUBNET:?}" "${SECURITY_GROUP:?}"
DISK_TYPE=${DISK_TYPE:-network-ssd}

# на образе 2.1 Spark 3.3.2 и Python 3.8; 2.2 со Spark 3.5 выдают только по запросу
yc dataproc cluster create lichess \
    --zone "${ZONE:-ru-central1-a}" \
    --service-account-name sa-lichess \
    --version "${DATAPROC_VERSION:-2.1}" \
    --services hdfs,yarn,spark,livy \
    --bucket "$BUCKET" \
    --security-group-ids "$SECURITY_GROUP" \
    --ssh-public-keys-file "${SSH_KEY:-$HOME/.ssh/yc_kt.pub}" \
    --ui-proxy \
    --property livy:livy.spark.deploy-mode=client \
    --subcluster name=master,role=masternode,resource-preset="${MASTER_PRESET:-s3-c4-m16}",disk-type="$DISK_TYPE",disk-size="${MASTER_DISK:-50}",subnet-name="$SUBNET",assign-public-ip=false \
    --subcluster name=data,role=datanode,resource-preset="${DATA_PRESET:-s3-c8-m32}",disk-type="$DISK_TYPE",disk-size="${DATA_DISK:-100}",subnet-name="$SUBNET",hosts-count="${DATA_HOSTS:-3}",assign-public-ip=false
