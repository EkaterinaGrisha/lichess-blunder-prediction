from pyspark.sql import Window, functions as F
from pyspark.sql.types import ArrayType, BooleanType, IntegerType, StringType, StructField, StructType

from pgn import parse_eval, parse_moves, speed, split_game

MOVE = StructType([
    StructField("ply", IntegerType()),
    StructField("san", StringType()),
    StructField("judgement", StringType()),
    StructField("eval_cp", IntegerType()),
    StructField("eval_mate", IntegerType()),
    StructField("clock", IntegerType()),
])

GAME = StructType([
    StructField("game_id", StringType()),
    StructField("utc_date", StringType()),
    StructField("utc_time", StringType()),
    StructField("white_elo", IntegerType()),
    StructField("black_elo", IntegerType()),
    StructField("time_control", StringType()),
    StructField("base", IntegerType()),
    StructField("increment", IntegerType()),
    StructField("speed", StringType()),
    StructField("result", StringType()),
    StructField("termination", StringType()),
    StructField("eco", StringType()),
    StructField("opening", StringType()),
    StructField("has_eval", BooleanType()),
    StructField("moves", ArrayType(MOVE)),
])

FEATURES = [
    "move_number", "white", "mover_elo", "opp_elo", "elo_diff", "base", "increment",
    "eval_before", "abs_eval_before", "mate_before", "opp_last_swing",
    "clock_before", "clock_fraction", "time_spent", "opp_time_spent",
    "is_capture", "is_check", "is_promotion",
]
CATEGORIES = ["speed", "piece"]


def to_int(value):
    return int(value) if value and value.isdigit() else None


def to_row(text):
    headers, movetext = split_game(text)
    time_control = headers.get("TimeControl", "-")
    base, increment = map(int, time_control.split("+")) if time_control != "-" else (None, None)
    moves = None
    # движок в базе Lichess оценивает примерно каждую десятую партию, остальные ходы не разбираем
    if "%eval" in movetext:
        moves = []
        for m in parse_moves(movetext):
            cp, mate = parse_eval(m["eval"]) if m["eval"] else (None, None)
            moves.append((m["ply"], m["san"], m["judgement"], cp, mate, m["clock"]))
    return (
        headers["Site"].rsplit("/", 1)[-1],
        headers.get("UTCDate"),
        headers.get("UTCTime"),
        to_int(headers.get("WhiteElo")),
        to_int(headers.get("BlackElo")),
        time_control,
        base,
        increment,
        speed(time_control),
        headers.get("Result"),
        headers.get("Termination"),
        headers.get("ECO"),
        headers.get("Opening"),
        moves is not None,
        moves,
    )


def read_games(spark, path):
    texts = spark.sparkContext.newAPIHadoopFile(
        path,
        "org.apache.hadoop.mapreduce.lib.input.TextInputFormat",
        "org.apache.hadoop.io.LongWritable",
        "org.apache.hadoop.io.Text",
        conf={"textinputformat.record.delimiter": "\n\n[Event "},
    ).values().filter(lambda t: t.strip())
    return (spark.createDataFrame(texts.map(to_row), GAME, verifySchema=False)
            .withColumn("utc_date", F.to_date("utc_date", "yyyy.MM.dd")))


def explode_moves(games):
    return (games.where("has_eval")
            .select("game_id", "utc_date", "speed", "base", "increment", "white_elo", "black_elo",
                    F.explode("moves").alias("m"))
            .select("*", "m.*")
            .drop("m"))


def mover_score(cp, mate, sign):
    # мат приравнивается к ±1000 сантипешек, как в анализе Lichess
    clipped = F.greatest(F.lit(-1000), F.least(F.lit(1000), cp * sign))
    return (F.when(mate.isNotNull(), F.when(mate * sign > 0, 1000).otherwise(-1000))
            .when(cp.isNotNull(), clipped))


def build_features(moves):
    game = Window.partitionBy("game_id").orderBy("ply")
    white = F.col("ply") % 2 == 1
    sign = F.when(white, 1).otherwise(-1)
    san = F.col("san")
    clock_before = F.coalesce(F.lag("clock", 2).over(game), F.col("base"))
    mover_elo = F.when(white, F.col("white_elo")).otherwise(F.col("black_elo"))
    opp_elo = F.when(white, F.col("black_elo")).otherwise(F.col("white_elo"))

    df = (moves
          .where(F.col("base").isNotNull())
          .withColumn("eval_before", mover_score(F.lag("eval_cp").over(game), F.lag("eval_mate").over(game), sign))
          .withColumn("eval_two_before", mover_score(F.lag("eval_cp", 2).over(game), F.lag("eval_mate", 2).over(game), sign))
          .withColumn("mate_before", F.lag("eval_mate").over(game).isNotNull().cast("int"))
          .withColumn("clock_before", clock_before)
          # первые ходы на Lichess не тратят время на часах
          .withColumn("time_spent", F.when(F.col("ply") > 2, clock_before + F.col("increment") - F.col("clock")).otherwise(0))
          .withColumn("opp_time_spent", F.lag("time_spent").over(game))
          .where(F.col("eval_before").isNotNull() & (F.col("eval_cp").isNotNull() | F.col("eval_mate").isNotNull())))

    return df.select(
        "game_id", "utc_date", "speed", "ply", "san",
        ((F.col("ply") + 1) / 2).cast("int").alias("move_number"),
        white.cast("int").alias("white"),
        mover_elo.alias("mover_elo"),
        opp_elo.alias("opp_elo"),
        (mover_elo - opp_elo).alias("elo_diff"),
        "base", "increment",
        "eval_before",
        F.abs("eval_before").alias("abs_eval_before"),
        "mate_before",
        (F.col("eval_before") - F.col("eval_two_before")).alias("opp_last_swing"),
        "clock_before",
        (F.col("clock_before") / F.greatest(F.col("base"), F.lit(1))).alias("clock_fraction"),
        "time_spent", "opp_time_spent",
        F.when(san.startswith("O"), "castle")
         .when(san.substr(1, 1).isin("N", "B", "R", "Q", "K"), san.substr(1, 1))
         .otherwise("P").alias("piece"),
        san.contains("x").cast("int").alias("is_capture"),
        san.contains("+").cast("int").alias("is_check"),
        san.contains("=").cast("int").alias("is_promotion"),
        F.when(F.col("judgement") == "blunder", 1).otherwise(0).alias("label"),
    )
