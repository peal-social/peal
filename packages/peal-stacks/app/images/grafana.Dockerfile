# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b

# Grafana with what it provisions itself: the dashboards, in the folder
# Peal, and, on a stage that cannot reach its API, the data sources. Built
# with packages/peal-docker/config/ as its context, the server's dashboards
# (packages/peal-server/grafana/) as the `dashboards` build context, and the
# stage's data sources folder, written by src/Grafana.ts (empty where the
# stack declares them as Grafana.DataSource resources), as `datasources`,
# and the stage's alerting folder, written by src/GrafanaAlerting.ts (the
# rules, the contact points, the heartbeat), as `alerting`.
FROM grafana/grafana:13.3.1@sha256:0615ec4fbd4072004b7d86b46ded63013a74b7d6eb1119273dd89e8fa25c13cf
COPY production/grafana/dashboards.yaml /etc/grafana/provisioning/dashboards/dashboards.yaml
COPY --from=dashboards *.json /etc/grafana/dashboards/
COPY --from=datasources . /etc/grafana/provisioning/datasources/
COPY --from=alerting . /etc/grafana/provisioning/alerting/
