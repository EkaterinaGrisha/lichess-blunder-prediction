#!/bin/bash
set -euo pipefail
: "${SUBNET:?}"

yc compute instance create lichess-ingest \
    --zone "${ZONE:-ru-central1-a}" \
    --platform standard-v3 --cores "${CORES:-4}" --memory "${MEMORY:-8}" \
    --create-boot-disk image-folder-id=standard-images,image-family=ubuntu-2204-lts,size="${DISK_SIZE:-150}",type=network-hdd \
    --network-interface subnet-name="$SUBNET",nat-ip-version=ipv4 \
    --service-account-name sa-lichess \
    --ssh-key "${SSH_KEY:-$HOME/.ssh/yc_kt.pub}"
