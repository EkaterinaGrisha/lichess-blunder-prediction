import sys

from pyspark.sql import SparkSession, functions as F

curated, features_path, report = sys.argv[1:4]
spark = SparkSession.builder.appName("lichess-06-aggregates").getOrCreate()

games = spark.read.parquet(f"{curated}/games")
features = spark.read.parquet(features_path).cache()


def save(df, name):
    df.coalesce(1).write.mode("overwrite").option("header", True).csv(f"{report}/aggregates/{name}")


def blunder_rate(df, column, bin_expr):
    return (df.withColumn(column, bin_expr)
            .groupBy("speed", column)
            .agg(F.count("*").alias("moves"), F.round(F.avg("label"), 5).alias("blunder_rate"))
            .orderBy("speed", column))


save(games.groupBy("speed").agg(F.count("*").alias("games"),
                                F.sum(F.col("has_eval").cast("int")).alias("games_with_eval"))
     .orderBy(F.desc("games")), "games_by_speed")
save(games.groupBy("utc_date").count().orderBy("utc_date"), "games_by_date")
save(blunder_rate(features, "elo_bin", (F.floor(F.col("mover_elo") / 100) * 100).cast("int")), "blunder_by_elo")
# с добавкой за ход остаток на часах может превысить начальное время, такие ходы идут в последний интервал
clock_bin = F.round(F.floor(F.least(F.col("clock_fraction"), F.lit(1.0)) * 20) / 20, 2)
save(blunder_rate(features, "clock_bin", clock_bin), "blunder_by_clock")
save(blunder_rate(features, "move_bin", (F.floor(F.col("move_number") / 5) * 5).cast("int")), "blunder_by_move")
