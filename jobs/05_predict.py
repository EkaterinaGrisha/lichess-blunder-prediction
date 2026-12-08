import sys

from pyspark.ml import PipelineModel
from pyspark.ml.evaluation import BinaryClassificationEvaluator
from pyspark.ml.functions import vector_to_array
from pyspark.sql import SparkSession, functions as F

from etl import FEATURES, build_features, explode_moves, read_games

pgn, model_path, output = sys.argv[1:4]
spark = SparkSession.builder.appName("lichess-05-predict").getOrCreate()

model = PipelineModel.load(model_path)
features = build_features(explode_moves(read_games(spark, pgn))).fillna(0, subset=FEATURES)
scored = model.transform(features).withColumn("p", vector_to_array("probability")[1]).cache()

print("ROC AUC:", BinaryClassificationEvaluator().evaluate(scored))
scored.orderBy(F.desc("p")).select("game_id", "ply", "san", "eval_before", "time_spent", "label", "p").show(15)
(scored.select("game_id", "ply", "san", "speed", "label", F.round("p", 4).alias("p"))
 .orderBy("game_id", "ply")
 .coalesce(1).write.mode("overwrite").option("header", True).csv(output))
