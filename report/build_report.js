const fs = require("fs");
const path = require("path");
const {
  AlignmentType, Document, Footer, HeadingLevel, ImageRun, LevelFormat, Packer, PageBreak, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
} = require("docx");

const ROOT = path.resolve(__dirname, "..");
const REPORTS = path.resolve(ROOT, process.argv[2] || "data/cloud/reports");
const FIGURES = path.resolve(ROOT, process.argv[3] || "data/cloud/figures");
const OUT = path.resolve(__dirname, process.argv[4] || "report.docx");
const SCOPE = process.argv[5] || "10 млн партий 1–4 ноября";

const read = (name) => JSON.parse(fs.readFileSync(path.join(REPORTS, name)));
const bench = read("benchmark.json");
const metrics = read("metrics.json");
const parse = read("parse.json");
const feats = read("features.json");

const FONT = "Arial";
const WIDTH = 9026;
const int = (n) => Math.round(n).toLocaleString("ru-RU");
const num = (x, d = 1) => x.toFixed(d).replace(".", ",");
const pct = (x, d = 1) => num(x * 100, d) + "%";
const mb = (b) => num(b / 1e6, 1);

let figureNo = 0;
let tableNo = 0;

function runs(content) {
  return (Array.isArray(content) ? content : [content]).map((c) => (typeof c === "string" ? new TextRun(c) : c));
}
const ph = (text) => new TextRun({ text: `[${text}]`, highlight: "yellow" });
const code = (text) => new TextRun({ text, font: "Courier New", size: 19 });
const p = (content, opts = {}) => new Paragraph({ children: runs(content), spacing: { after: 120 }, ...opts });
const h1 = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_1 });
const h2 = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_2 });
const bullet = (content) => new Paragraph({ children: runs(content), numbering: { reference: "bullets", level: 0 }, spacing: { after: 60 } });
const caption = (text) => new Paragraph({ children: [new TextRun({ text, italics: true, size: 20, color: "444444" })], spacing: { after: 200 } });

function codeBlock(lines) {
  return lines.map((line, i) => new Paragraph({
    children: [code(line || " ")],
    shading: { type: ShadingType.CLEAR, color: "auto", fill: "F2F2F2" },
    spacing: { after: i === lines.length - 1 ? 160 : 0 },
  }));
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function figure(file, text, maxWidth = 600) {
  const [w, h] = pngSize(file);
  const width = Math.min(maxWidth, w);
  figureNo += 1;
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new ImageRun({ type: "png", data: fs.readFileSync(file), transformation: { width, height: Math.round((width * h) / w) } })],
    }),
    caption(`Рис. ${figureNo}. ${text}`),
  ];
}

function table(header, rows, widths, title) {
  tableNo += 1;
  const total = widths.reduce((a, b) => a + b, 0);
  const cols = widths.map((w) => Math.round((w / total) * WIDTH));
  cols[cols.length - 1] += WIDTH - cols.reduce((a, b) => a + b, 0);
  const cell = (content, i, head) => new TableCell({
    width: { size: cols[i], type: WidthType.DXA },
    shading: head ? { type: ShadingType.CLEAR, color: "auto", fill: "E8E8E8" } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ children: head ? [new TextRun({ text: content, bold: true })] : runs(content) })],
  });
  return [
    caption(`Таблица ${tableNo}. ${title}`),
    new Table({
      width: { size: WIDTH, type: WidthType.DXA },
      columnWidths: cols,
      rows: [
        new TableRow({ tableHeader: true, children: header.map((c, i) => cell(c, i, true)) }),
        ...rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, i, false)) })),
      ],
    }),
    p(""),
  ];
}

const formats = bench.formats;
const csv = formats.find((f) => f.format === "csv" && f.codec === "none");
const zstd = formats.find((f) => f.format === "parquet" && f.codec === "zstd");
const lr = metrics.models.logreg;
const gbt = metrics.models.gbt;
const topWeights = Object.entries(gbt.weights).sort((a, b) => b[1] - a[1]).slice(0, 3);
const parquet = (codec) => formats.find((f) => f.format === "parquet" && f.codec === codec);
const parquetRange = (key) => {
  const v = formats.filter((f) => f.format === "parquet").map((f) => f[key]);
  return `${num(Math.min(...v))}–${num(Math.max(...v))} с`;
};

function aggregate(name) {
  const dir = path.join(REPORTS, "aggregates", name);
  const file = fs.readdirSync(dir).find((f) => f.endsWith(".csv"));
  const [head, ...lines] = fs.readFileSync(path.join(dir, file), "utf8").trim().split("\n");
  const cols = head.split(",");
  return lines.map((line) => Object.fromEntries(line.split(",").map((v, i) => [cols[i], v])));
}
const byElo = aggregate("blunder_by_elo");
const byMove = aggregate("blunder_by_move");
const blitzRate = (rows, bin, value) => Number(rows.find((r) => r.speed === "blitz" && Number(r[bin]) === value).blunder_rate);

const fields = (s) => Object.fromEntries(s.slice(7, -1).split(",").map((f) => f.split(":")));
const inferred = fields(bench.schema.inferred);
const explicit = fields(bench.schema.explicit);
const mismatched = Object.keys(explicit).filter((k) => inferred[k] !== explicit[k]);

const MONTH_GAMES = 95146393;
const evalShare = parse.games_with_eval / parse.games;
const BENCH = `выборке из ${int(bench.rows)} ходов (${pct(bench.rows / parse.moves, 0)} таблицы ходов, ${SCOPE})`;

const PRICE = { cpu: 1.24, ram: 0.33, dpCpu: 0.14, dpRam: 0.03, hdd: 0.0048, nat: 0.4, ip: 0.26, s3: 0.0033, ds: 18.72 };
const vmHour = 4 * PRICE.cpu + 8 * PRICE.ram + 30 * PRICE.hdd + PRICE.ip;
const dpHour = 6 * (PRICE.cpu + PRICE.dpCpu) + 24 * (PRICE.ram + PRICE.dpRam) + 50 * PRICE.hdd;
// время жизни ресурсов 7–8 декабря: от created_at до конца удаления
const HOURS = { vm: 25.8 / 60, dp: 138.5 / 60, nat: 175 / 60, dp2: 19.2 / 60, nat2: 20.3 / 60, dp3: 48.2 / 60, nat3: 48.9 / 60, ds: (2.5 + 38.7) / 60 };
const STORED_GB = 7.3;
const cost = {
  vm: vmHour * HOURS.vm, dp: dpHour * HOURS.dp, dp2: dpHour * HOURS.dp2, dp3: dpHour * HOURS.dp3,
  nat: PRICE.nat * (HOURS.nat + HOURS.nat2 + HOURS.nat3),
  s3: (STORED_GB - 1) * PRICE.s3 * 24, ds: PRICE.ds * HOURS.ds,
};
const totalCost = Object.values(cost).reduce((a, b) => a + b, 0);

const body = [
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1800, after: 200 }, children: [new TextRun({ text: "Итоговый проект по дисциплине", size: 26 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 400 }, children: [new TextRun({ text: "«Автоматизация машинного обучения»", size: 26 })] }),
  new Paragraph({
    alignment: AlignmentType.CENTER, spacing: { after: 600 },
    children: [new TextRun({ text: "Прогнозирование грубых ошибок в шахматных партиях по данным Lichess на Apache Spark", bold: true, size: 36 })],
  }),
  new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun("Студент: Григорьева Екатерина, группа РИМ-250921к")] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200 }, children: [new TextRun("Декабрь 2026")] }),
  new Paragraph({ children: [new PageBreak()] }),

  h1("1. Описание проекта"),
  h2("1.1. Задача"),
  p("В партиях с компьютерным анализом Lichess отмечает грубые ошибки (зевки) знаком ??. В проекте обучается модель, которая по контексту хода оценивает вероятность того, что ход окажется зевком. Контекст включает оценку позиции до хода, время на ход и остаток на часах, рейтинги игроков, контроль времени, номер и тип хода. Оценка позиции после хода в признаки не входит, потому что из неё получается сама метка."),
  p("Модель отвечает на два вопроса. Первый: от каких условий зависит частота зевков, то есть от рейтинга, нехватки времени и стадии партии. Второй: насколько точно по контексту можно отобрать ходы, которые стоит разобрать в первую очередь при анализе партии."),

  h2("1.2. Данные"),
  ...table(["Характеристика", "Значение"], [
    ["Источник", "открытая база партий Lichess, database.lichess.org"],
    ["Лицензия", "CC0"],
    ["Способ получения", "файл скачивается с сайта на ВМ в Yandex Cloud и загружается в Object Storage (ingest/download_and_split.sh)"],
    ["Формат", "PGN (текст), сжатие zstd"],
    ["Период", "ноябрь 2026 года, все рейтинговые партии; на кластере обработаны первые 10 млн партий месяца, сыгранные 1–4 ноября"],
    ["Объём", "30,9 ГБ в сжатом виде, 95 146 393 партии; около 211 ГБ текста по оценке на образце (2,2 КБ на партию)"],
    ["Партии с анализом движка", `${pct(evalShare, 2)} из ${int(parse.games)} партий прогона, полуходов в них ${int(parse.moves)}; за месяц по этой доле около ${num((evalShare * MONTH_GAMES) / 1e6)} млн партий и ${int((parse.moves / parse.games) * MONTH_GAMES / 1e6)} млн полуходов`],
  ], [1, 2.6], "Характеристики данных"),
  p("Партия в PGN состоит из заголовков и записи ходов. В заголовках записаны рейтинги, контроль времени, дата и результат. После каждого хода в фигурных скобках стоит остаток времени на часах, а в партиях с анализом ещё и оценка Stockfish. Ход, который анализ признал зевком, помечен знаком ??:"),
  ...codeBlock([
    '[WhiteElo "951"]  [BlackElo "984"]  [TimeControl "600+5"]  [UTCDate "2026.11.01"]',
    "7... Qxd4 { [%eval 0.62] [%clk 0:02:43] } 8. Nxd4 { [%eval 0.68] [%clk 0:02:41] }",
    "8... Bc5?? { [%eval 6.18] [%clk 0:02:38] }",
  ]),
  p("Статистика по первым 200 тыс. партиям месяца (scripts/sample_stats.py): в партии с оценкой в среднем 65,0 полухода, зевков ?? 6,01% ходов, ошибок ? 9,37%, неточностей ?! 5,72%. Класс контроля времени (bullet, blitz, rapid и другие) определяется по полю TimeControl по границам Lichess: оценка длительности base + 40 × increment меньше 30, 180, 480 и 1500 секунд."),
  ...figure(path.join(FIGURES, "games_by_speed.png"), `Партии по контролю времени на ${SCOPE}`, 480),

  h2("1.3. Почему Apache Spark"),
  bullet("Распакованный файл месяца занимает около 211 ГБ и не помещается в оперативную память одной машины: у ноутбука, на котором отлаживался код, 32 ГБ."),
  bullet("Признаки считаются оконными функциями по партии на таблице примерно из 600 млн ходов. Для этого данные сортируются и перераспределяются между узлами, и Spark выполняет это с выгрузкой на диск."),
  bullet("Файл месяца режется на ~190 файлов (в прогоне на 10 млн партий их 20), и каждый читается своей задачей параллельно."),
  bullet("Spark MLlib обучает модели на распределённой таблице, без выгрузки данных в память одного процесса."),
  bullet(`Один и тот же код работает в режиме local[*] на образце и на кластере Data Proc. Разбор ${SCOPE} (${num(bench.pgn_bytes / 1e9)} ГБ в gzip) на кластере с одним узлом данных на 4 vCPU занял 10 мин 35 с.`),

  h2("1.4. Архитектура"),
  ...figure(path.join(__dirname, "diagrams", "architecture.png"), "Распределённая архитектура обработки, конфигурация для полного месяца"),
  p("Файл скачивается на временную ВМ в Compute Cloud и режется на части, части загружаются в бакет Object Storage. Обработка и обучение идут на кластере Data Proc. Задачи запускаются с ноутбука командой yc dataproc job create-pyspark, ноутбук DataSphere выполняет ячейки на кластере в сессии Livy. Результаты и модели пишутся обратно в бакет, агрегаты попадают в дашборд DataLens."),
  p("Для полного месяца рассчитан кластер из мастер-узла s3-c4-m16 (4 vCPU, 16 ГБ) и трёх узлов данных s3-c8-m32 (8 vCPU, 32 ГБ каждый). Квота облака курса 8 vCPU и 50 ГБ памяти в зоне ru-central1-d, поэтому прогон 7 декабря 2026 года шёл на первых 10 млн партий месяца на мастер-узле s3-c2-m8 (2 vCPU, 8 ГБ) и одном узле данных s3-c4-m16 (4 vCPU, 16 ГБ) с дисками network-hdd."),

  h1("2. Хранение данных"),
  h2("2.1. Выбор системы хранения"),
  p("Все данные хранятся в Yandex Object Storage. Spark читает и пишет бакет через s3a от имени сервисного аккаунта кластера, поэтому ключи доступа в коде не нужны. Хранилище отделено от вычислений: кластер создаётся на время расчётов и удаляется, а данные остаются в бакете. Файлы записываются один раз и потом только читаются, точечных запросов и обновлений нет."),
  p("ClickHouse не используется. Для него нужен постоянно работающий кластер, а все запросы в проекте пакетные и выполняются Spark по файлам Parquet. Агрегаты для дашборда занимают сотни строк и хранятся в CSV."),

  h2("2.2. Стратегия оптимизации хранения"),
  ...table(["Префикс", "Содержимое", "Формат", "Срок хранения"], [
    ["raw/", "исходный файл месяца", ".pgn.zst", "до конца проекта"],
    ["staging/pgn/", "~190 частей по 500 тыс. партий", ".pgn.gz", "удаляется после разбора"],
    ["curated/games", "заголовки всех партий", "Parquet zstd, партиции speed", "до конца проекта"],
    ["curated/moves", "ходы партий с оценкой", "Parquet zstd, партиции speed, utc_date", "до конца проекта"],
    ["features/", "признаки и метка", "Parquet zstd, партиции speed, utc_date", "до конца проекта"],
    ["models/, reports/", "модели, метрики, агрегаты, графики", "Spark ML, JSON, CSV, PNG", "сдаются как артефакты"],
  ], [1.2, 1.8, 1.8, 1.3], "Зоны бакета"),
  bullet(`Формат Parquet со сжатием zstd: на ${BENCH} ходы занимают ${mb(csv.bytes)} МБ в CSV и ${mb(zstd.bytes)} МБ в Parquet zstd, в ${num(csv.bytes / zstd.bytes, 1)} раза меньше (раздел 3.3).`),
  bullet("Партиционирование по классу контроля времени и дате: запросы и обучение по одному классу или периоду читают только нужные каталоги."),
  bullet("Перед записью данные перераспределяются по колонкам партиционирования, поэтому в каждой партиции лежит один файл. За месяц получается около 150 каталогов вместо тысяч мелких файлов."),
  bullet("Промежуточные части staging/ удаляются после разбора. Исходный файл можно скачать с Lichess заново, поэтому raw/ удаляется после сдачи проекта."),

  h2("2.3. ETL-пайплайн"),
  ...figure(path.join(__dirname, "diagrams", "etl.png"), "ETL-пайплайн и сервисы Yandex Cloud"),
  p("Extract: ВМ скачивает файл с Lichess, проверяет его командой zstd -t и кладёт в raw/. Затем файл распаковывается потоком и режется на части по 500 тыс. партий в gzip, части загружаются в staging/. Для прогона на 10 млн партий скрипт получает число партий вторым аргументом и читает файл потоком до нужной партии, без сохранения на диск и проверки zstd -t. Загрузка и нарезка 10 млн партий на ВМ с 4 vCPU заняли 18 мин 13 с. Transform: задача 01 разбирает PGN в таблицы games и moves, задача 03 считает признаки. Load: результаты каждой задачи записываются в Parquet в бакет, модели и агрегаты используются в DataSphere и DataLens."),

  h1("3. Обработка данных"),
  p("Весь пайплайн состоит из шести задач Spark (jobs/01–06), которые запускаются последовательно скриптом infra/run_pipeline.sh. Каждая задача читает результат предыдущей из бакета и пишет свой результат туда же, поэтому любую задачу можно перезапустить отдельно."),
  h2("3.1. Изменение типа файлов"),
  p("Исходный файл .pgn.zst Spark не может разделить на части, и весь файл читала бы одна задача. Поэтому на ВМ файл распаковывается и режется на gzip-части, каждую часть Spark читает своей задачей. Запись одной партии занимает несколько строк, поэтому части читаются с разделителем записей \\n\\n[Event, и одна запись соответствует одной партии:"),
  ...codeBlock([
    "texts = spark.sparkContext.newAPIHadoopFile(",
    '    path, "org.apache.hadoop.mapreduce.lib.input.TextInputFormat",',
    '    "org.apache.hadoop.io.LongWritable", "org.apache.hadoop.io.Text",',
    '    conf={"textinputformat.record.delimiter": "\\n\\n[Event "},',
    ").values()",
  ]),
  p("Задача 01 разбирает каждую партию регулярными выражениями (jobs/pgn.py) и записывает две таблицы в Parquet: games с заголовками всех партий и moves с ходами партий, в которых есть оценка движка."),
  p([`Результат на ${SCOPE}: ${int(parse.games)} партий, из них ${int(parse.games_with_eval)} с оценкой, ходов в них ${int(parse.moves)}. Разбор и запись двух таблиц заняли ${num(parse.parse_and_cache_s + parse.write_games_s + parse.write_moves_s, 0)} с.`]),

  h2("3.2. Определение схемы"),
  p("Схема задаётся явно через StructType. Партия хранится как строка с вложенным массивом ходов, и обе схемы лежат в jobs/etl.py:"),
  ...codeBlock([
    "MOVE = StructType([",
    '    StructField("ply", IntegerType()), StructField("san", StringType()),',
    '    StructField("judgement", StringType()), StructField("eval_cp", IntegerType()),',
    '    StructField("eval_mate", IntegerType()), StructField("clock", IntegerType()),',
    "])",
    'GAME = StructType([..., StructField("moves", ArrayType(MOVE))])',
    "games = spark.createDataFrame(texts.map(to_row), GAME, verifySchema=False)",
  ]),
  p([
    `Задача 02 сравнивает явную схему с выводом схемы по данным. Чтобы вывести типы, Spark читает CSV таблицы ходов целиком ещё один раз: на ${BENCH} это ${num(bench.schema.infer_s)} с на ${mb(csv.bytes)} МБ. `,
    mismatched.length
      ? `Выведенные типы совпали с заданными, кроме ${mismatched.map((k) => `${k}: ${inferred[k]} вместо ${explicit[k]}`).join(", ")}. Так вывел Spark 3.3 на кластере, а Spark 3.5 на образце вывел для всех колонок заданные типы (data/reports/benchmark.json). `
      : "Здесь выведенные типы совпали с заданными. ",
    "При явной схеме лишний проход не нужен, а типы не зависят от содержимого файла и версии Spark.",
  ]),

  h2("3.3. Сжатие данных"),
  ...table(["Формат", "Сжатие", "Размер, МБ", "Запись, с", "Чтение, с"],
    formats.map((f) => [f.format === "csv" ? "CSV" : "Parquet", f.codec, mb(f.bytes), num(f.write_s), num(f.read_s)]),
    [1, 1, 1, 1, 1], `Таблица ходов в разных форматах на ${BENCH}`),
  ...figure(path.join(FIGURES, "formats.png"), `Размер и время полного чтения таблицы ходов на ${BENCH}`),
  p([`Parquet хранит данные по колонкам, и повторяющиеся значения (идентификатор партии, рейтинги, контроль времени) кодируются словарём. Поэтому даже без сжатия он занимает ${mb(formats.find((f) => f.format === "parquet" && f.codec === "none").bytes)} МБ против ${mb(csv.bytes)} МБ у CSV. Для всех таблиц выбран zstd: файлы с ним на ${pct(parquet("zstd").bytes / parquet("gzip").bytes - 1)} больше, чем с gzip, и на ${pct(1 - parquet("zstd").bytes / parquet("snappy").bytes, 0)} меньше, чем со snappy. Запись Parquet со всеми кодеками заняла ${parquetRange("write_s")}, чтение ${parquetRange("read_s")}.`]),

  h2("3.4. Партиционирование"),
  p("Таблица games разбита по классу контроля времени (speed), таблицы moves и features по классу и дате (speed, utc_date). Перед записью вызывается repartition по тем же колонкам, чтобы в каждой партиции был один файл:"),
  ...codeBlock([
    'features.repartition("speed", "utc_date")',
    '    .write.mode("overwrite").option("compression", "zstd")',
    '    .partitionBy("speed", "utc_date").parquet(target)',
  ]),
  p(`Задача 02 сравнивает один и тот же запрос (доля зевков в blitz за первую неделю ноября) на таблице с партициями и без. На ${BENCH} запрос по таблице с партициями занял ${num(bench.partitioning.partitioned_s)} с, без партиций ${num(bench.partitioning.flat_s)} с. Выигрыша здесь нет: все даты прогона попадают в первую неделю, и фильтр по дате не отсекает ни одного каталога.`),

  h2("3.5. Кеширование"),
  p("Кеш (persist с уровнем MEMORY_AND_DISK) используется там, где одна таблица читается несколько раз:"),
  bullet("в задаче 01 разобранные партии пишутся в две таблицы, и без кеша PGN разбирался бы дважды;"),
  bullet("в задаче 02 таблица ходов записывается в шести форматах;"),
  bullet("в задаче 04 обучающая и тестовая выборки нужны обеим моделям и всем метрикам."),
  p(`На ${SCOPE} агрегат по обучающей выборке без кеша считался ${num(metrics.cache.uncached_s)} с, а после кеширования ${num(metrics.cache.cached_s)} с; само кеширование заняло ${num(metrics.cache.cache_s)} с.`),

  h2("3.6. DAG"),
  ...figure(path.join(__dirname, "diagrams", "dag.png"), "DAG задач пайплайна и наборов данных"),
  p("Снимки из Spark History Server сделаны на повторном запуске задач 01 и 03 на двух частях (1 млн партий): журналы событий Spark лежат в HDFS кластера и удаляются вместе с ним."),
  ...figure(path.join(__dirname, "screenshots", "dag_01.png"), "DAG записи таблицы ходов в задаче 01: чтение PGN и кешированной таблицы (InMemoryTableScan), перераспределение и сортировка перед записью", 300),
  ...figure(path.join(__dirname, "screenshots", "dag_03.png"), "DAG записи признаков в задаче 03: обмен по game_id, две оконные функции (Window), перераспределение по speed и utc_date и запись", 480),

  h1("4. Обучение модели"),
  h2("4.1. Пайплайн анализа данных"),
  p("Пайплайн запускается одной командой. Локально скрипт scripts/run_local.sh режет образец на четыре части и запускает задачи 01–06 через spark-submit --master local[*]. В облаке infra/run_pipeline.sh загружает код в бакет и по очереди отправляет задачи на кластер:"),
  ...codeBlock([
    "yc dataproc job create-pyspark --cluster-name lichess --name train \\",
    "    --main-python-file-uri s3a://$BUCKET/code/04_train.py \\",
    "    --python-file-uris s3a://$BUCKET/code/pgn.py,s3a://$BUCKET/code/etl.py,s3a://$BUCKET/code/common.py \\",
    "    --args s3a://$BUCKET/features --args s3a://$BUCKET/models --args s3a://$BUCKET/reports",
  ]),
  ...table(["Задача", "Время"], [
    ["01 разбор PGN", "10 мин 35 с"],
    ["02 форматы", "3 мин 51 с"],
    ["03 признаки", "5 мин 5 с"],
    ["04 модели", "21 мин 57 с"],
    ["06 агрегаты", "4 мин 11 с"],
    ["Всего", "45 мин 38 с"],
  ], [2, 1], "Время задач на кластере 7 декабря 2026 года, 10 млн партий (по started_at и finished_at задач Data Proc)"),
  p("Каждая задача создаёт сессию Spark одной строкой. Настройки (YARN, доступ к бакету через сервисный аккаунт) берутся из конфигурации кластера, локально из параметров spark-submit:"),
  ...codeBlock(['spark = SparkSession.builder.appName("lichess-04-train").getOrCreate()']),
  p("Библиотеки: PySpark (pyspark.sql, pyspark.ml), pandas, pyarrow, matplotlib; Yandex Cloud CLI для создания ресурсов и запуска задач. Локально стоят Spark 3.5 и Python 3.11, на образе Data Proc 2.1 Spark 3.3.2 и Python 3.8. Код работает на обеих версиях: на образце метрики моделей совпадают до четвёртого знака."),
  p("Ноутбук notebooks/lichess.ipynb выполняется в проекте DataSphere на ВМ c1.4 с коннектором Spark к кластеру lichess. Ячейки, которые начинаются с #!spark, выполняются в сессии Livy на кластере: драйвер работает на мастер-узле (у кластера задано свойство livy:livy.spark.deploy-mode=client) и читает бакет с правами сервисного аккаунта кластера. Флаг --variables передаёт переменную ноутбука в одну ячейку, --return_variables возвращает таблицу Spark в ноутбук как pandas DataFrame для графиков. Весь ноутбук на 10 млн партий выполнился за 3 минуты."),
  p("Коннектор при старте ВМ поднимает ещё одну сессию Spark с драйвером на ВМ. Без статического ключа в настройках S3 коннектора Object Storage отвечает этой сессии 403 SignatureDoesNotMatch, а на узле данных с 12 ГБ памяти YARN она занимает 10 ГБ, и сессия Livy ждёт в очереди. Поэтому вторая ячейка ноутбука останавливает её и создаёт сессию Livy. Проекту заданы каталог, сервисный аккаунт sa-lichess с ролями dataproc.agent, dataproc.user, vpc.user и iam.serviceAccounts.user, подсеть кластера с NAT-шлюзом и группа безопасности кластера."),
  ...codeBlock([
    "spark.stop()",
    "%create_livy_session --cluster lichess --id lichess",
    "",
    "#!spark --cluster lichess --session lichess --variables DATA --return_variables by_speed",
    'games = spark.read.parquet(f"{DATA}/curated/games")',
    'by_speed = games.groupBy("speed").count()',
  ]),
  ...figure(path.join(__dirname, "screenshots", "datasphere_notebook.png"), "Ноутбук в DataSphere 8 декабря 2026 года: ячейка #!spark выполняется в сессии Livy на кластере lichess"),
  ...figure(path.join(__dirname, "screenshots", "datasphere_model.png"), "Модель бустинга из бакета в той же сессии: ROC AUC 0,830 и PR AUC 0,300 на тестовых партиях 10% выборки признаков"),

  h2("4.2. Признаки"),
  ...table(["Признак", "Описание"], [
    ["move_number, white", "номер хода; ход белых (1) или чёрных (0)"],
    ["mover_elo, opp_elo, elo_diff", "рейтинг ходящего, соперника и их разница"],
    ["base, increment, speed", "контроль времени: начальное время и добавка, с; класс контроля"],
    ["eval_before, abs_eval_before", "оценка позиции до хода с точки зрения ходящего в сантипешках, ограничена ±1000 (мат = ±1000), и её модуль"],
    ["mate_before", "до хода у одной из сторон был форсированный мат"],
    ["opp_last_swing", "насколько изменилась оценка после последнего хода соперника"],
    ["clock_before, clock_fraction", "остаток времени до хода, с, и его доля от начального"],
    ["time_spent, opp_time_spent", "время на этот ход и на предыдущий ход соперника, с"],
    ["piece, is_capture, is_check, is_promotion", "фигура (P, N, B, R, Q, K, рокировка), взятие, шах, превращение"],
    ["label", "1, если Lichess отметил ход знаком ??"],
  ], [1.4, 2.6], "Признаки модели (jobs/etl.py, build_features)"),
  p(`Признаки считаются оконными функциями по партии в порядке ходов (lag по game_id). На ${SCOPE} получилось ${int(feats.rows)} ходов, зевков среди них ${int(feats.blunders)} (${pct(feats.blunders / feats.rows)}).`),

  h2("4.3. Архитектура моделей"),
  p("Обучаются две модели Spark MLlib, каждая как Pipeline, который сохраняется целиком вместе с преобразованиями признаков:"),
  bullet("логистическая регрессия: StringIndexer и OneHotEncoder для speed и piece, VectorAssembler, StandardScaler, LogisticRegression (100 итераций);"),
  bullet("градиентный бустинг: StringIndexer, VectorAssembler, GBTClassifier (100 деревьев глубины 6, доля подвыборки 0,8)."),
  p("Выборка делится по партиям: ходы партии с pmod(hash(game_id), 5) = 0 идут в тест (20%), остальные в обучение. Так ходы одной партии не попадают в обе части. Качество измеряется площадью под ROC-кривой и под кривой точность-полнота: зевков мало, и вторая метрика чувствительнее к ошибкам на редком классе."),
  p("Обе модели учатся на одной выборке. На кластере задачи 02 и 04 берут случайные 10% ходов (переменная FRACTION в infra/run_pipeline.sh): на прогоне 7 декабря обучение заняло 22 из 46 мин работы задач. На образце берутся все ходы."),

  h2("4.4. Результаты"),
  ...table(["Модель", "Обучающих ходов", "Обучение, с", "ROC AUC", "PR AUC"], [
    ["Логистическая регрессия", int(metrics.train_rows), num(lr.fit_s), num(lr.roc_auc, 3), num(lr.pr_auc, 3)],
    ["Градиентный бустинг", int(metrics.train_rows), num(gbt.fit_s), num(gbt.roc_auc, 3), num(gbt.pr_auc, 3)],
  ], [2, 1.4, 1, 1, 1], `Качество на тестовых ${int(metrics.test_rows)} ходах, ${SCOPE}`),
  p([`Доля зевков в тесте ${pct(metrics.positive_rate)}, столько же даёт PR AUC случайной модели. Бустинг выигрывает у логистической регрессии ${num(gbt.roc_auc - lr.roc_auc, 3)} ROC AUC. На образце из 198 тыс. партий бустинг давал ROC AUC 0,832 и PR AUC 0,304 на 988 957 обучающих ходах (data/reports/metrics.json): обучающая выборка в ${num(metrics.train_rows / 988957)} раза больше качество не повысила.`]),
  ...figure(path.join(FIGURES, "roc_pr.png"), `ROC- и PR-кривые на ${SCOPE}`),
  ...figure(path.join(FIGURES, "calibration.png"), "Калибровка: средняя предсказанная вероятность и доля зевков по децилям", 380),
  p(`Самые важные признаки бустинга: ${topWeights.map(([k, v]) => `${k} (${num(v, 2)})`).join(", ")}. Сильнее всего риск зевка связан с тем, что произошло на доске ходом раньше: если соперник только что ошибся, игрок чаще ошибается в ответ.`),
  ...figure(path.join(FIGURES, "importance.png"), "Важность признаков в градиентном бустинге", 450),
  p("Проверка работоспособности: задача 05 загружает сохранённую модель из бакета и применяет её к партиям, которых не было ни в обучении, ни в тесте. Локально это 2 тыс. последних партий образца: в них 194 партии с оценкой и 12 735 ходов, ROC AUC бустинга 0,841. Результат по каждому ходу записывается в CSV."),
  p("Частота зевков по условиям партии:"),
  ...figure(path.join(FIGURES, "blunder_by_elo.png"), `Доля зевков в зависимости от рейтинга, ${SCOPE}`, 520),
  ...figure(path.join(FIGURES, "blunder_by_clock.png"), `Доля зевков в зависимости от остатка времени на часах, ${SCOPE}`, 520),
  ...figure(path.join(FIGURES, "blunder_by_move.png"), `Доля зевков в зависимости от номера хода, ${SCOPE}`, 520),
  p(`На ${SCOPE} в blitz игроки с рейтингом 1000–1099 зевают в ${pct(blitzRate(byElo, "elo_bin", 1000))} ходов, с рейтингом 2000–2099 в ${pct(blitzRate(byElo, "elo_bin", 2000))}. В первых пяти ходах зевков почти нет (${pct(blitzRate(byMove, "move_bin", 0))} в blitz), к 20-му ходу их доля растёт до ${pct(blitzRate(byMove, "move_bin", 20))}.`),

  h1("5. Ссылки, структура проекта и затраты"),
  ...table(["Ресурс", "Ссылка"], [
    ["Папка на Яндекс Диске", ph("ссылка, Проект_№Группы")],
    ["Проект в DataSphere", "https://datasphere.yandex.cloud/communities/bt17pkqrdae5tc1ihkk4/projects/bt1hbna8v2v90vai50cn"],
    ["Бакет Object Storage с артефактами", "https://console.yandex.cloud/folders/b1g7efovgr7anomimoqb/storage/buckets/lichess-blunders-30513c"],
    ["Репозиторий GitHub", "https://github.com/EkaterinaGrisha/lichess-blunder-prediction"],
    ["Дашборд DataLens", "https://datalens.yandex/1id2oeikbr00k"],
  ], [1.4, 2.6], "Ссылки"),
  p("Структура репозитория:"),
  ...codeBlock([
    "jobs/      задачи Spark 01–06 и общие модули pgn.py, etl.py, common.py",
    "ingest/    загрузка исходного файла и нарезка на ВМ",
    "infra/     создание ВМ и кластера Data Proc, запуск пайплайна",
    "scripts/   локальный прогон, статистика образца, графики",
    "README.md  описание и инструкция воспроизведения",
  ]),
  ...figure(path.join(__dirname, "screenshots", "bucket.png"), "Бакет lichess-blunders-30513c в консоли Yandex Cloud после прогона на 10 млн партий"),
  ...figure(path.join(__dirname, "screenshots", "repo.png"), "Репозиторий проекта на GitHub"),
  p("Инструкция воспроизведения находится в README.md репозитория: локальный прогон на образце и запуск в Yandex Cloud."),
  ...figure(path.join(__dirname, "screenshots", "datalens.png"), `Дашборд DataLens по агрегатам задачи 06, ${SCOPE}; на графиках долей зевков только корзины, где не меньше 500 ходов`),
  h2("Анализ затрат"),
  p("Цены Yandex Cloud с НДС по прайс-листу биллинга, действуют с 30 апреля 2026 года. Узел Data Proc стоит как ВМ Compute Cloud той же конфигурации плюс наценка за управляемый сервис."),
  ...table(["Ресурс", "Цена"], [
    ["vCPU Intel Ice Lake, 100%", "1,24 ₽/ч, наценка Data Proc 0,14 ₽/ч"],
    ["1 ГБ памяти", "0,33 ₽/ч, наценка Data Proc 0,03 ₽/ч"],
    ["Диск network-ssd / network-hdd", "0,0199 / 0,0048 ₽ за ГБ в час"],
    ["NAT-шлюз", "0,40 ₽/ч, трафик через шлюз бесплатный"],
    ["Публичный IP-адрес ВМ", "0,26 ₽/ч"],
    ["Object Storage, стандартное хранение", "0,0033 ₽ за ГБ в час, первый ГБ бесплатно"],
    ["DataSphere, конфигурация c1.4", "18,72 ₽/ч"],
  ], [2, 2], "Цены ресурсов"),
  p(`Час кластера из мастер-узла s3-c4-m16 и трёх узлов s3-c8-m32 с дисками SSD стоит 86,4 ₽, вместе с NAT-шлюзом 86,8 ₽. Кластер прогона 7 декабря (s3-c2-m8 и s3-c4-m16, диски HDD 20 и 30 ГБ) стоит ${num(dpHour, 2)} ₽ в час и работал ${num(HOURS.dp, 2)} ч, из них задачи шли 45,6 мин. Месяц в ${num(MONTH_GAMES / parse.games)} раза больше 10 млн партий, и на 24 vCPU узлов данных его задачи займут около ${num((45.6 * MONTH_GAMES) / parse.games / 6 / 60)} ч, если время растёт линейно с объёмом данных и падает линейно с числом ядер. Масштабирование по ядрам не проверялось.`),
  ...table(["Сервис", "Ресурс", "Время работы", "Стоимость, ₽"], [
    ["Compute Cloud", "ВМ lichess-ingest: 4 vCPU, 8 ГБ, диск HDD 30 ГБ, публичный IP", `${num(HOURS.vm, 2)} ч`, num(cost.vm, 2)],
    ["Data Proc", "s3-c2-m8 и s3-c4-m16, диски HDD 20 и 30 ГБ, прогон на 10 млн партий", `${num(HOURS.dp, 2)} ч`, num(cost.dp, 2)],
    ["Data Proc", "тот же кластер, снимки DAG и подключение DataSphere", `${num(HOURS.dp2, 2)} ч`, num(cost.dp2, 2)],
    ["Data Proc", "тот же кластер 8 декабря, ноутбук DataSphere", `${num(HOURS.dp3, 2)} ч`, num(cost.dp3, 2)],
    ["Virtual Private Cloud", "NAT-шлюз lichess-nat, три захода", `${num(HOURS.nat + HOURS.nat2 + HOURS.nat3, 2)} ч`, num(cost.nat, 2)],
    ["Object Storage", `хранение ${num(STORED_GB)} ГБ`, "сутки", num(cost.s3, 2)],
    ["DataSphere", "ВМ c1.4 (4 vCPU, 32 ГБ), сообщество на личном платёжном аккаунте", `${num(HOURS.ds, 2)} ч`, num(cost.ds, 2)],
    ["Итого", "", "", num(totalCost, 2)],
  ], [1.2, 2.2, 1, 1], "Затраты на облачные ресурсы 7–8 декабря 2026 года"),
  p("Третий заход 8 декабря нужен был для ноутбука DataSphere: кластер создан в 07:40 (UTC+5) и удалён в 08:29, NAT-шлюз и таблица маршрутов удалены в 08:29, ВМ DataSphere освобождена в 08:27. После этого yc dataproc cluster list, yc compute instance list, yc vpc gateway list и yc vpc address list в каталоге курса возвращают пустые списки."),
  ...figure(path.join(__dirname, "screenshots", "dataproc_operations.png"), "Операции Data Proc 7 декабря: два создания и два удаления кластера lichess"),
  ...figure(path.join(__dirname, "screenshots", "compute_operations.png"), "Операции Compute Cloud: ВМ lichess-ingest и узлы кластера созданы и удалены"),
  ...figure(path.join(__dirname, "screenshots", "vpc_operations.png"), "Операции VPC 7 декабря: NAT-шлюз и таблица маршрутов созданы и удалены после каждого захода"),
  ...figure(path.join(__dirname, "screenshots", "datasphere_stopped.png"), "Проект DataSphere после освобождения ВМ: активных конфигураций нет"),

  h1("6. Ограничения"),
  p("Метка взята из отметок Lichess. Правило из исходного кода Lichess (шансы на победу по оценке с константой 0,00368208 и пороги 0,1, 0,2, 0,3) воспроизводит эти отметки в 93,2% ходов образца, причину расхождения в остальных 6,8% установить не удалось. Поэтому модель учится повторять отметки Lichess, а собственное определение зевка в проекте не используется."),
  p("В обучение попадают только партии с компьютерным анализом, около 10% всех партий. Анализ запрашивают сами игроки, поэтому выводы о частоте зевков могут не переноситься на все партии Lichess."),
  p("Тестовая выборка отделена по партиям, но одни и те же игроки встречаются и в обучении, и в тесте. На партиях новых игроков качество может оказаться ниже."),
];

const doc = new Document({
  creator: "Ekaterina Grigoreva",
  title: "Прогнозирование грубых ошибок в шахматных партиях по данным Lichess",
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: "Normal", name: "Normal", quickFormat: true, run: { font: FONT, size: 22 } },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 32, bold: true }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { font: FONT, size: 26, bold: true }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: {
    config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] }],
  },
  sections: [{
    properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18 })] })] }) },
    children: body,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log(OUT);
});
