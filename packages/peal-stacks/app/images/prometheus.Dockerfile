# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# Prometheus, with its configuration inside, receiving the collector's and
# Tempo's remote writes. Built with packages/peal-docker/config/ as its
# context. Thirty days or 5 GB, as production keeps.
FROM prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06
COPY prometheus.yaml /etc/prometheus/prometheus.yaml
CMD ["--config.file=/etc/prometheus/prometheus.yaml", "--storage.tsdb.path=/prometheus", "--storage.tsdb.retention.time=30d", "--storage.tsdb.retention.size=5GB", "--web.enable-remote-write-receiver", "--enable-feature=exemplar-storage"]
