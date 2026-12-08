import sys

from pyspark import StorageLevel
from pyspark.sql import SparkSession, functions as F

from common import remove, save_json, size_of, timed

curated, pgn, scratch, report = sys.argv[1:5]
fraction = float(sys.argv[5]) if len(sys.argv) > 5 else 1.0
spark = SparkSession.builder.appName("lichess-02-benchmark").getOrCreate()

moves = spark.read.parquet(f"{curated}/moves")
if fraction < 1:
    moves = moves.sample(fraction=fraction, seed=42)
moves = moves.persist(StorageLevel.MEMORY_AND_DISK)
rows, cache_s = timed(moves.count)


def scan(df):
    return df.agg(F.count("*"), F.sum("eval_cp"), F.sum("clock")).collect()


def blitz_week(df):
    week = (F.col("speed") == "blitz") & (F.col("utc_date") <= "2026-11-07")
    return df.where(week).agg(F.avg(F.when(F.col("judgement") == "blunder", 1).otherwise(0))).collect()


result = {"fraction": fraction, "rows": rows, "cache_s": cache_s, "pgn_bytes": size_of(spark, pgn), "formats": []}
for fmt, codec in [("csv", "none"), ("csv", "gzip"),
                   ("parquet", "none"), ("parquet", "snappy"), ("parquet", "gzip"), ("parquet", "zstd")]:
    path = f"{scratch}/{fmt}_{codec}"
    writer = moves.write.mode("overwrite").option("compression", codec)
    if fmt == "csv":
        _, write_s = timed(lambda: writer.option("header", True).csv(path))
        _, read_s = timed(lambda: scan(spark.read.schema(moves.schema).option("header", True).csv(path)))
    else:
        _, write_s = timed(lambda: writer.parquet(path))
        _, read_s = timed(lambda: scan(spark.read.parquet(path)))
    result["formats"].append({"format": fmt, "codec": codec, "bytes": size_of(spark, path),
                              "write_s": write_s, "read_s": read_s})

inferred, infer_s = timed(lambda: spark.read.option("header", True).option("inferSchema", True)
                          .csv(f"{scratch}/csv_none"))
result["schema"] = {
    "infer_s": infer_s,
    "inferred": inferred.schema.simpleString(),
    "explicit": moves.schema.simpleString(),
}

moves.write.mode("overwrite").option("compression", "zstd").partitionBy("speed", "utc_date").parquet(f"{scratch}/partitioned")
_, partitioned_s = timed(lambda: blitz_week(spark.read.parquet(f"{scratch}/partitioned")))
_, flat_s = timed(lambda: blitz_week(spark.read.parquet(f"{scratch}/parquet_zstd")))
result["partitioning"] = {"partitioned_s": partitioned_s, "flat_s": flat_s}

remove(spark, scratch)
save_json(spark, result, f"{report}/benchmark.json")
print(result)
