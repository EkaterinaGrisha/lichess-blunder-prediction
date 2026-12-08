#!/bin/bash
# Запускается на ВМ ingest (infra/create_vm.sh) с сервисным аккаунтом sa-lichess.
# Второй аргумент ограничивает число партий: тогда файл читается потоком и на диск целиком не попадает.
set -euo pipefail
: "${BUCKET:?}"
MONTH=${1:-2026-11}
GAMES=${2:-0}

sudo apt-get update -q && sudo apt-get install -y -q zstd pigz
curl -sSL https://storage.yandexcloud.net/yandexcloud-yc/install.sh | bash -s -- -i "$HOME/yc" -n
export PATH=$HOME/yc/bin:$PATH
yc config set instance-service-account true

FILE=lichess_db_standard_rated_${MONTH}.pgn.zst
URL=https://database.lichess.org/standard/$FILE

# .zst не делится на части при чтении, поэтому режем по 500 тыс. партий в отдельные gzip-файлы:
# каждый файл Spark читает своей задачей
split_games() {
    mkdir -p chunks
    awk -v max="$GAMES" '/^\[Event /{
        if (max && n == max) exit
        if (n % 500000 == 0) {
            if (out) close(out)
            out = sprintf("pigz -1 > chunks/chunk_%04d.pgn.gz", n / 500000)
        }
        n++
    } { print | out } END { if (n < max) exit 1 }'
}

if [ "$GAMES" -gt 0 ]; then
    # после выхода awk curl и zstdcat падают на закрытом канале, поэтому проверяется только код awk:
    # обрыв загрузки он ловит по недобранному числу партий
    set +o pipefail
    curl -sS "$URL" | zstdcat 2>/dev/null | split_games
    set -o pipefail
else
    wget -q --show-progress "$URL"
    zstd -t "$FILE"
    yc storage s3 cp "$FILE" "s3://$BUCKET/raw/$FILE"
    zstdcat "$FILE" | split_games
fi
yc storage s3 cp --recursive --only-show-errors chunks "s3://$BUCKET/staging/pgn/month=$MONTH/"
