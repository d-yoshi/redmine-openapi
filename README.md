# Unofficial OpenAPI specification for the Redmine API

[![CI](https://github.com/d-yoshi/redmine-openapi/actions/workflows/ci.yaml/badge.svg)](https://github.com/d-yoshi/redmine-openapi/actions/workflows/ci.yaml)
[![Latest release](https://badgen.net/github/release/d-yoshi/redmine-openapi/latest?label=Latest%20release)](https://github.com/d-yoshi/redmine-openapi/releases/latest)

This specification covers Redmine's REST API and outbound webhooks. It draws on Redmine's official documentation and source code. Automated tests check the definitions against a running Redmine instance.

## Documentation

Browse the [API reference](https://d-yoshi.github.io/redmine-openapi/) for the release marked **Latest** on GitHub.

See the [maintenance policy](docs/maintenance-policy.md) for maintained versions and backport criteria, and the [guide index](docs/README.md) for customization, testing, and release procedures.

## Download

Choose a [release](https://github.com/d-yoshi/redmine-openapi/releases) that matches your exact Redmine version and pin its full tag. Current tags use `<Redmine-version>-r<N>`, such as `6.1.3-r2`. The revision number starts at 1 for each Redmine version.

Check the release's **Assets** for the available variants and use the `openapi` field to confirm which OpenAPI version your tools need to support.

| Asset | Use |
| --- | --- |
| `openapi.yaml` | General use, including client generation. |
| `openapi.strict.yaml` | Response and webhook payload validation, including checks for undeclared properties. |

See the [customization guide](docs/customization.md) for details on choosing a variant and adapting the specification for your Redmine installation or code generator.

For a specific release, replace `<tag>` in this URL with the full release tag.

```text
https://github.com/d-yoshi/redmine-openapi/releases/download/<tag>/openapi.yaml
```

This URL downloads `openapi.yaml` from the release marked **Latest** on GitHub.

```text
https://github.com/d-yoshi/redmine-openapi/releases/latest/download/openapi.yaml
```

For releases with retired tag formats, check the Redmine version recorded in the release notes. If CI used a rolling Redmine image, the notes give an estimated patch version. Current release notes flag breaking corrections and include a generated changelog when there is a previous release to compare.

SemVer parsers treat `-rN` as a prerelease suffix and can order revisions differently from their numeric order. Choose package versions for generated clients separately from the specification's `info.version`.

You can also check out a release tag with git, or fetch `openapi.yaml` from a tag via a raw URL.

## Reference

- [Redmine API Official Developer Guide](https://www.redmine.org/projects/redmine/wiki/Rest_api)
