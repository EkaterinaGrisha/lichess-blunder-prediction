import sys

from pyspark.sql import SparkSession

from common import save_json, size_of, timed
from etl import build_features

curated, target = sys.argv[1:3]
spark = SparkSession.builder.appName("lichess-03-build-features").getOrCreate()

features = build_features(spark.read.parquet(f"{curated}/moves"))
_, write_s = timed(lambda: features
                   .repartition("speed", "utc_date")
                   .write.mode("overwrite").option("compression", "zstd")
                   .partitionBy("speed", "utc_date").parquet(target))

written = spark.read.parquet(target)
stats = {
    "rows": written.count(),
    "blunders": written.where("label = 1").count(),
    "bytes": size_of(spark, target),
    "write_s": write_s,
}
save_json(spark, stats, f"{target}/_stats/features.json")
print(stats)
