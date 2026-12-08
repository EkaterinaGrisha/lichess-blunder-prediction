import sys

from pyspark import StorageLevel
from pyspark.ml import Pipeline
from pyspark.ml.classification import GBTClassifier, LogisticRegression
from pyspark.ml.evaluation import BinaryClassificationEvaluator
from pyspark.ml.feature import OneHotEncoder, StandardScaler, StringIndexer, VectorAssembler
from pyspark.ml.functions import vector_to_array
from pyspark.sql import SparkSession, functions as F

from common import save_json, timed
from etl import CATEGORIES, FEATURES

features_path, models, report = sys.argv[1:4]
fraction = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
spark = SparkSession.builder.appName("lichess-04-train").getOrCreate()

data = spark.read.parquet(features_path).fillna(0, subset=FEATURES)
if fraction < 1:
    data = data.sample(fraction=fraction, seed=42)
# делим по партиям, чтобы ходы одной партии не попали и в обучение, и в тест
is_test = F.expr("pmod(hash(game_id), 5) = 0")

_, uncached_s = timed(lambda: data.where(~is_test).agg(F.avg("label")).collect())
train = data.where(~is_test).persist(StorageLevel.MEMORY_AND_DISK)
test = data.where(is_test).persist(StorageLevel.MEMORY_AND_DISK)
n_train, cache_s = timed(train.count)
n_test = test.count()
_, cached_s = timed(lambda: train.agg(F.avg("label")).collect())
positive_rate = train.where("label = 1").count() / n_train


def indexers():
    return [StringIndexer(inputCol=c, outputCol=f"{c}_idx", handleInvalid="keep") for c in CATEGORIES]


logreg = Pipeline(stages=indexers() + [
    OneHotEncoder(inputCols=[f"{c}_idx" for c in CATEGORIES], outputCols=[f"{c}_vec" for c in CATEGORIES]),
    VectorAssembler(inputCols=FEATURES + [f"{c}_vec" for c in CATEGORIES], outputCol="raw"),
    StandardScaler(inputCol="raw", outputCol="features"),
    LogisticRegression(maxIter=100),
])
gbt = Pipeline(stages=indexers() + [
    VectorAssembler(inputCols=FEATURES + [f"{c}_idx" for c in CATEGORIES], outputCol="features"),
    GBTClassifier(maxIter=100, maxDepth=6, subsamplingRate=0.8, seed=42),
])

roc = BinaryClassificationEvaluator(metricName="areaUnderROC")
pr = BinaryClassificationEvaluator(metricName="areaUnderPR")
metrics = {
    "fraction": fraction,
    "train_rows": n_train,
    "test_rows": n_test,
    "positive_rate": positive_rate,
    "cache": {"uncached_s": uncached_s, "cache_s": cache_s, "cached_s": cached_s},
    "models": {},
}
for name, pipeline in [("logreg", logreg), ("gbt", gbt)]:
    model, fit_s = timed(lambda: pipeline.fit(train))
    predictions = model.transform(test).persist(StorageLevel.MEMORY_AND_DISK)
    metrics["models"][name] = {
        "fit_s": fit_s,
        "roc_auc": roc.evaluate(predictions),
        "pr_auc": pr.evaluate(predictions),
    }
    model.write().overwrite().save(f"{models}/{name}")
    (predictions.select("speed", "label", vector_to_array("probability")[1].alias("p"))
     .sample(fraction=min(1.0, 300_000 / n_test), seed=1)
     .write.mode("overwrite").parquet(f"{report}/predictions/{name}"))
    predictions.unpersist()
    weights = (model.stages[-1].featureImportances if name == "gbt" else model.stages[-1].coefficients).toArray()
    names = FEATURES + [f"{c}_idx" for c in CATEGORIES] if name == "gbt" else FEATURES
    metrics["models"][name]["weights"] = dict(zip(names, [round(float(w), 4) for w in weights]))

save_json(spark, metrics, f"{report}/metrics.json")
print(metrics)
