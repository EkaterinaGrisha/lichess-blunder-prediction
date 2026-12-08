# Прогнозирование грубых ошибок в шахматных партиях по данным Lichess

Итоговый проект по дисциплине «Автоматизация машинного обучения».

Модель оценивает вероятность того, что сделанный ход грубая ошибка (зевок). Признаки: оценка позиции до хода, время на ход и остаток на часах, рейтинги игроков, контроль времени, номер хода и тип хода (фигура, взятие, шах). Метка взята из самой партии: в партиях с компьютерным анализом Lichess отмечает зевки знаком `??`.

## Данные

Открытая база партий Lichess, https://database.lichess.org, лицензия CC0. Формат PGN, текст со сжатием zstd. Используется файл за ноябрь 2026 года: 30,9 ГБ, 95 146 393 партии. В каждом ходе записано время на часах (`[%clk]`), в партиях с анализом ещё и оценка Stockfish (`[%eval]`) и отметки `?!`, `?`, `??`.

На первых 200 тыс. партиях месяца (`scripts/sample_stats.py`):

| показатель | значение |
|:--|:--|
| партий с оценкой движка | 19 665 (9,83%) |
| полуходов в такой партии | 65,0 в среднем |
| зевков `??` | 6,01% ходов с оценкой |
| ошибок `?` / неточностей `?!` | 9,37% / 5,72% |

## Структура

```
jobs/        задачи Spark
  pgn.py               разбор одной партии PGN
  etl.py               схемы, чтение PGN в DataFrame, признаки
  common.py            размер и запись файлов через Hadoop FS, замер времени
  01_parse_pgn.py      PGN → Parquet: таблицы games и moves
  02_benchmark.py      CSV и Parquet с разными кодеками, вывод схемы, партиционирование
  03_build_features.py признаки ходов оконными функциями
  04_train.py          логистическая регрессия и градиентный бустинг в Spark MLlib
  05_predict.py        применение сохранённой модели к новым партиям
  06_aggregates.py     агрегаты для графиков и дашборда
ingest/      загрузка исходного файла и нарезка на ВМ
infra/       ресурсы Yandex Cloud, ВМ и кластер Data Proc, запуск задач
notebooks/   ноутбук для DataSphere
scripts/     локальный прогон, статистика образца, графики
report/      сборка отчёта в Word и схемы
```

## Локальный запуск

Нужны Python 3.11 и Java 17.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

```bash
mkdir -p data && curl -s https://database.lichess.org/standard/lichess_db_standard_rated_2026-11.pgn.zst | zstdcat | awk '/^\[Event /{n++} n>200000{exit} {print}' > data/sample.pgn
```

```bash
./scripts/run_local.sh
```

Скрипт режет образец на четыре gzip-файла по 50 тыс. партий, последние 2 тыс. партий откладывает для проверки модели и прогоняет задачи 01–06 в Spark local. Результаты лежат в `data/`.

```bash
.venv/bin/python scripts/plots.py data/reports data/figures
```

## Запуск в Yandex Cloud

Нужен [Yandex Cloud CLI](https://yandex.cloud/ru/docs/cli/quickstart) с каталогом по умолчанию. Ключи и токены в репозитории не хранятся: задачи читают бакет от имени сервисного аккаунта кластера.

Сервисный аккаунт `sa-lichess`, бакет, NAT-шлюз для подсети и группа безопасности:

```bash
FOLDER=<id каталога> BUCKET=<имя бакета> NETWORK=default SUBNET=default-ru-central1-a ./infra/setup.sh
```

ВМ для загрузки. На ней скрипт скачивает файл месяца, проверяет его и режет на части по 500 тыс. партий в `staging/pgn/` бакета:

```bash
SUBNET=default-ru-central1-a ./infra/create_vm.sh
```

```bash
scp ingest/download_and_split.sh yc-user@<IP ВМ>:
```

```bash
ssh yc-user@<IP ВМ> "BUCKET=<имя бакета> ./download_and_split.sh 2026-11"
```

Второй аргумент скрипта ограничивает число партий, например `./download_and_split.sh 2026-11 10000000`. Тогда файл читается потоком до нужной партии и на диск ВМ попадают только части: на 10 млн партий это около 6 ГБ, и ВМ хватает диска `DISK_SIZE=30`. Зону ВМ задаёт `ZONE`, ядра и память `CORES` и `MEMORY`.

Кластер Data Proc: мастер-узел s3-c4-m16 и три узла данных s3-c8-m32 на SSD в зоне ru-central1-a. Размер задают переменные `MASTER_PRESET`, `DATA_PRESET` и `DATA_HOSTS`, зону и диски `ZONE`, `DISK_TYPE`, `MASTER_DISK` и `DATA_DISK`:

```bash
BUCKET=<имя бакета> SUBNET=default-ru-central1-a SECURITY_GROUP=<id группы> ./infra/create_cluster.sh
```

Задачи 01–06 по очереди. Задачи 02 и 04 берут долю ходов `FRACTION`, по умолчанию 0,1:

```bash
BUCKET=<имя бакета> ./infra/run_pipeline.sh
```

На образе Data Proc 2.1 стоят Spark 3.3.2 и Python 3.8, локально Spark 3.5 и Python 3.11. Код работает на обеих версиях, на образце метрики совпадают до четвёртого знака.

Ноутбук `notebooks/lichess.ipynb` запускается в DataSphere на ВМ с коннектором Spark к кластеру `lichess`. Вторая ячейка останавливает сессию Spark коннектора и создаёт на кластере сессию Livy `lichess`, ячейки с первой строкой `#!spark` выполняются в ней. Проекту DataSphere нужны каталог, сервисный аккаунт `sa-lichess`, подсеть кластера и группа безопасности `lichess-dataproc`.

Кластер с настройками по умолчанию стоит 86,8 ₽ в час вместе с NAT-шлюзом (цены декабря 2026). После работы ресурсы удаляются:

```bash
yc dataproc cluster delete lichess
```

```bash
yc compute instance delete lichess-ingest
```

```bash
yc vpc subnet update default-ru-central1-a --disassociate-route-table && yc vpc route-table delete lichess-rt && yc vpc gateway delete lichess-nat
```

## Прогон на 10 млн партий

Прогон 7 декабря 2026 года шёл в облаке курса. Его квота: 8 vCPU и 50 ГБ памяти только в зоне ru-central1-d, свободного SSD нет. ВМ загрузки была на 4 vCPU с диском 30 ГБ, кластер из мастера s3-c2-m8 и одного узла данных s3-c4-m16 на network-hdd:

```bash
ssh yc-user@<IP ВМ> "BUCKET=<имя бакета> ./download_and_split.sh 2026-11 10000000"
```

```bash
ZONE=ru-central1-d DISK_TYPE=network-hdd MASTER_PRESET=s3-c2-m8 MASTER_DISK=20 DATA_PRESET=s3-c4-m16 DATA_HOSTS=1 DATA_DISK=30 BUCKET=<имя бакета> SUBNET=default-ru-central1-d SECURITY_GROUP=<id группы> ./infra/create_cluster.sh
```

Первые 10 млн партий месяца сыграны 1–4 ноября: по 3,06, 3,16 и 3,14 млн в первые три дня и 0,65 млн 4 ноября. Оценку движка имеют 998 906 партий, в них 65 653 391 ход. В таблице признаков 64 409 376 ходов, из них 3 819 313 зевков (5,93%).

| этап | время |
|:--|--:|
| загрузка и нарезка, 20 частей, 5,7 ГиБ | 18 мин 13 с |
| создание кластера | 4 мин |
| 01 разбор PGN | 10 мин 35 с |
| 02 форматы | 3 мин 51 с |
| 03 признаки | 5 мин 5 с |
| 04 модели | 21 мин 57 с |
| 06 агрегаты | 4 мин 11 с |

Модели обучены на доле 0,1: 5 152 698 ходов в обучении и 1 292 843 в тесте (`reports/metrics.json` в бакете).

| модель | обучение, с | ROC AUC | PR AUC |
|:--|--:|--:|--:|
| логистическая регрессия | 97 | 0,7548 | 0,2044 |
| градиентный бустинг | 1011 | 0,8294 | 0,2957 |
