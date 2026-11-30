# peal-contract

The public HTTP API over the domain models: its groups, their request, response and error schemas, and its OpenAPI document in `out/openapi.json`, which the docs render and the SDKs will be generated from. It depends on `peal-domain-shared` and `effect` only.

It also carries the plain value modules of the former contract that the site, the docs and peal-ui read: the rate card (`peal-contract/rate-card`, with `billing-plans` and `int64`), the data-processing registry (`peal-contract/data-processing`), the docs' address (`peal-contract/docs-link`), the platforms (`peal-contract/platform`), the post text rules (`peal-contract/post-text`, with `target-options` and `x-links`), the media content types (`peal-contract/media-content-type`) and the ad networks (`peal-contract/ad-network`). They are imported by path, and copied unchanged but for `post-text`'s import of `media-content-type`; the last two were cut out of the former API's media and ads groups.

These carried modules are plain values the site, the docs and the design system read, kept here until the model that owns each is ported.

Apache-2.0, in `LICENSE`, with its `NOTICE`.

The layout, the dependency rule and how to run it all are in [`packages/peal-domain/README.md`](../peal-domain/README.md).
