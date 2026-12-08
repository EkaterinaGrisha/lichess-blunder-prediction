import sys

from pyspark import StorageLevel
from pyspark.sql import SparkSession

from common import save_json, timed
from etl import explode_moves, read_games

source, target = sys.argv[1:3]
spark = SparkSession.builder.appName("lichess-01-parse-pgn").getOrCreate()

games = read_games(spark, source).persist(StorageLevel.MEMORY_AND_DISK)
n_games, parse_s = timed(games.count)
n_eval = games.where("has_eval").count()

_, games_s = timed(lambda: games.drop("moves")
                   .repartition("speed", "utc_date")
                   .write.mode("overwrite").option("compression", "zstd")
                   .partitionBy("speed").parquet(f"{target}/games"))

_, moves_s = timed(lambda: explode_moves(games)
                   .repartition("speed", "utc_date")
                   .write.mode("overwrite").option("compression", "zstd")
                   .partitionBy("speed", "utc_date").parquet(f"{target}/moves"))

stats = {
    "games": n_games,
    "games_with_eval": n_eval,
    "moves": spark.read.parquet(f"{target}/moves").count(),
    "parse_and_cache_s": parse_s,
    "write_games_s": games_s,
    "write_moves_s": moves_s,
}
save_json(spark, stats, f"{target}/_stats/parse.json")
print(stats)
