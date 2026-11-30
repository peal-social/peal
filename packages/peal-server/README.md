# peal-server

The server that hosts every domain model: the Drizzle stores and their migrations, the public API's handlers, the redirect, the staff routes, MCP, a local entry and the cluster target in `alchemy.run.ts`. It exports its telemetry over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set, and `grafana/domain-models.json` is the models' dashboard.

The layout, the dependency rule and how to run, test and deploy it are in [`packages/peal-domain/README.md`](../peal-domain/README.md).
