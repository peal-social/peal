# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# Grafana with what it provisions inside: the data sources, linked to each
# other, and the dashboards. Built with packages/peal-docker/config/ as its
# context, and the server's dashboards (packages/peal-server/grafana/) as
# the `dashboards` build context.
FROM grafana/grafana:13.3.1@sha256:0615ec4fbd4072004b7d86b46ded63013a74b7d6eb1119273dd89e8fa25c13cf
COPY grafana/datasources.yaml /etc/grafana/provisioning/datasources/datasources.yaml
COPY production/grafana/dashboards.yaml /etc/grafana/provisioning/dashboards/dashboards.yaml
COPY --from=dashboards *.json /etc/grafana/dashboards/
