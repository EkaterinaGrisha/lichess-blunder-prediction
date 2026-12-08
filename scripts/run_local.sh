#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

export PYSPARK_PYTHON=.venv/bin/python
SUBMIT=(.venv/bin/spark-submit --master "local[*]" --driver-memory 8g
        --py-files jobs/pgn.py,jobs/etl.py,jobs/common.py)

if [ ! -d data/staging/pgn ]; then
    mkdir -p data/staging/pgn
    awk '/^\[Event /{
        n++
        if (n == 198001) { close(out); out = "cat > data/demo.pgn" }
        else if (n <= 198000 && (n - 1) % 50000 == 0) {
            if (out) close(out)
            out = sprintf("gzip -1 > data/staging/pgn/chunk_%04d.pgn.gz", (n - 1) / 50000)
        }
    } { print | out }' data/sample.pgn
fi

"${SUBMIT[@]}" jobs/01_parse_pgn.py "data/staging/pgn/*.pgn.gz" data/curated
"${SUBMIT[@]}" jobs/02_benchmark.py data/curated data/staging/pgn data/tmp data/reports
"${SUBMIT[@]}" jobs/03_build_features.py data/curated data/features
"${SUBMIT[@]}" jobs/04_train.py data/features data/models data/reports
"${SUBMIT[@]}" jobs/05_predict.py data/demo.pgn data/models/gbt data/reports/demo_predictions
"${SUBMIT[@]}" jobs/06_aggregates.py data/curated data/features data/reports
