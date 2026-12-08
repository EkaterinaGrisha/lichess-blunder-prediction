#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${BUCKET:?}"
S3=s3a://$BUCKET

yc storage s3 cp --recursive --only-show-errors --exclude "*__pycache__*" jobs "s3://$BUCKET/code/"
LIBS=$S3/code/pgn.py,$S3/code/etl.py,$S3/code/common.py

run() {
    local name=$1 script=$2
    shift 2
    local args=()
    for a in "$@"; do args+=(--args "$a"); done
    yc dataproc job create-pyspark --cluster-name lichess --name "$name" \
        --main-python-file-uri "$S3/code/$script" --python-file-uris "$LIBS" "${args[@]}"
}

run parse 01_parse_pgn.py "$S3/staging/pgn/*/*.pgn.gz" "$S3/curated"
run benchmark 02_benchmark.py "$S3/curated" "$S3/staging/pgn" "$S3/tmp/benchmark" "$S3/reports" "${FRACTION:-0.1}"
run features 03_build_features.py "$S3/curated" "$S3/features"
run train 04_train.py "$S3/features" "$S3/models" "$S3/reports" "${FRACTION:-0.1}"
run aggregates 06_aggregates.py "$S3/curated" "$S3/features" "$S3/reports"
