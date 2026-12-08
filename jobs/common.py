import json
import time


def hadoop_path(spark, path):
    p = spark._jvm.org.apache.hadoop.fs.Path(path)
    return p.getFileSystem(spark._jsc.hadoopConfiguration()), p


def size_of(spark, path):
    fs, p = hadoop_path(spark, path)
    return fs.getContentSummary(p).getLength()


def remove(spark, path):
    fs, p = hadoop_path(spark, path)
    fs.delete(p, True)


def save_json(spark, obj, path):
    fs, p = hadoop_path(spark, path)
    out = fs.create(p, True)
    out.write(bytearray(json.dumps(obj, ensure_ascii=False, indent=2).encode()))
    out.close()


def timed(action):
    start = time.perf_counter()
    result = action()
    return result, round(time.perf_counter() - start, 1)
