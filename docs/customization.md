# Customizing the OpenAPI specification

Use an [OpenAPI Overlay](https://spec.openapis.org/overlay/v1.1.0.html) to define changes in a separate YAML file and generate a customized OpenAPI specification. The build commands in this guide leave the downloaded specification unchanged.

Overlays can define custom-field types for your installation, describe responses modified by plugins, and adjust schemas for a code generator. Applying an Overlay changes the generated OpenAPI specification without transforming the HTTP request or response data exchanged with Redmine.

## Choose a release asset

Choose a [release of this specification](https://github.com/d-yoshi/redmine-openapi/releases) matching your Redmine version and check which files it provides under **Assets**. Pin the complete release tag, including the `-rN` revision suffix.

| Asset                 | Difference                                                                                           | Typical use                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `openapi.yaml`        | Omits `additionalProperties: false`, allowing undeclared properties in the affected object schemas.  | General use, including client generation.                                                   |
| `openapi.strict.yaml` | Retains `additionalProperties: false` wherever the source schemas declare it.                        | Detecting undeclared properties in REST responses and webhook payloads.                    |

The two assets otherwise have the same schema constraints, including types, required properties, and `oneOf`. The strict variant does not narrow custom-field types for your installation or adapt schemas to a particular generator. You can apply an Overlay to either asset.

If a Redmine plugin adds response properties, declare those properties in your Overlay when using the strict asset. Object schemas that explicitly allow additional properties, such as maps of custom-field IDs to values, retain that behavior in both assets.

## Prepare the build

The examples use Redocly CLI `2.79.0` and Node.js 24. Replace `<release-tag>` with the full tag of your chosen release. You can run these commands without cloning this repository.

```sh
mkdir redmine-api-custom
cd redmine-api-custom

REDMINE_SPEC_TAG='<release-tag>'
curl --fail --location \
  "https://github.com/d-yoshi/redmine-openapi/releases/download/${REDMINE_SPEC_TAG}/openapi.yaml" \
  --output openapi.base.yaml
```

When the release includes the strict asset, use `openapi.strict.yaml` in the download URL and keep `openapi.base.yaml` as the local filename.

Save the following as `redocly.yaml`:

```yaml
extends:
  - recommended-strict
rules:
  tag-description: off
```

Use the standalone configuration above for these examples. The repository's build configuration includes a decorator that removes `additionalProperties: false` for distribution; using the repository configuration could remove constraints you intended to keep.

## Check the Overlay targets

The examples use OpenAPI 3.1 syntax and the schema structure of the standard series. Before applying an example, verify that each `target` selects the intended schemas in `openapi.base.yaml`.

For the custom-field examples, start at `$.components.schemas.custom_field_value.properties.value` and follow its `$ref` if present. Use the path to the schema that defines `oneOf` in place of `$.components.schemas.custom_field_response_value_type`. Keep the `.oneOf` suffix on targets that select the array.

Redocly skips actions with unmatched targets and continues the build. Save the Overlay as `custom.overlay.yaml`.

## Example: single-valued custom fields

Suppose your Redmine installation uses only single-valued custom fields whose response values are strings or `null`. The following Overlay narrows the shared schema for custom-field response values:

```yaml
overlay: 1.1.0
info:
  title: Single-valued custom-field responses
  version: 1.0.0
actions:
  - target: $.components.schemas.custom_field_response_value_type.oneOf
    remove: true
  - target: $.components.schemas.custom_field_response_value_type
    update:
      type: [string, "null"]
```

The Overlay narrows the `value` property wherever a response uses `custom_field_value`. Validators using the customized specification reject array values for that property. To use different value types for specific fields or resource types, define separate schemas and reference them from the affected response schemas.

The request schemas use a separate value component, `custom_field_request_value_type`, which this Overlay leaves unchanged. Both the `custom_fields` array of field objects and the `custom_field_values` map keyed by field ID reference that component. Customize it separately to change the value schema for both request formats.

Define custom-field schemas to match the JSON values actually returned by Redmine. A numeric custom field can return a JSON string such as `"42"`; declaring the value as `integer` in the specification does not convert that JSON string to a number.

## Example: a plugin changes a response type

Suppose a Redmine plugin changes the `description` property in issue responses from a string to an object with `plain` and `html` string properties, while still allowing `null`. The Overlay updates `issue.summary` for issue lists and `issue` for issue details. The change to `issue` also applies to `201` creation responses that reference it.

```yaml
overlay: 1.1.0
info:
  title: Plugin issue descriptions
  version: 1.0.0
actions:
  - target: "$.components.schemas['issue', 'issue.summary'].properties.description"
    remove: true
  - target: "$.components.schemas['issue', 'issue.summary'].properties"
    update:
      description:
        type: [object, "null"]
        additionalProperties: false
        required:
          - plain
          - html
        properties:
          plain:
            type: string
          html:
            type: string
```

Replace the example object with the JSON structure your plugin returns. The first action removes the original property schema and its constraints. After the replacement, both response schemas require `description`.

You can also use an Overlay to add response properties or change which values can be `null` and which properties are required. If a plugin changes responses for only some operations that share a schema, define a separate schema for the affected responses and update their references.

## Example: a generator cannot handle custom-field unions

Before modifying the specification for code generation, check whether your generator has suitable configuration options or type mappings. If your generator cannot handle the `oneOf` constraints on custom-field values, the following Overlay removes those constraints:

```yaml
overlay: 1.1.0
info:
  title: Unconstrained custom-field values for generation
  version: 1.0.0
actions:
  - target: $.components.schemas.custom_field_response_value_type.oneOf
    remove: true
  - target: $.components.schemas.custom_field_request_value_type.oneOf
    remove: true
```

Removing these two `oneOf` constraints leaves both value schemas as `{}`, allowing any JSON value. Generated types depend on the generator and target language. Inspect the output before using the generated client.

Other unions in the specification remain unchanged and may need separate adjustments for your generator. Keep a separate specification with the custom-field value constraints intact for response validation.

## Example: a generator cannot handle alternative required inputs

Two request components use `anyOf` to require at least one of two properties:

| Component | Request object | Alternatives |
| --- | --- | --- |
| `create_membership` | The `membership` object inside a membership-creation body | `user_id` or `user_ids` |
| `add_watcher` | The issue-watcher addition body | `user_id` or `watcher` |

If your generator cannot handle these alternatives, use the following Overlay to relax them. The `add_watcher` component uses an `allOf` array to apply its `anyOf` constraint alongside the property types.

```yaml
overlay: 1.1.0
info:
  title: Request alternatives for generation
  version: 1.0.0
actions:
  - target: $.components.schemas.create_membership.anyOf
    remove: true
  - target: $.components.schemas.add_watcher.allOf
    remove: true
```

The customized specification allows the alternative fields to be omitted. It retains the field types and still requires the membership request body, its `membership` wrapper, and `role_ids`. Use the base constraints when validating requests against Redmine's input requirements.

## Generate a REST-only client

Some generators create REST client methods from the `webhooks` section. For example, the OpenAPI Generator 7.28.0 `typescript-fetch` template generates a method for `/eventDelivery`. Redmine sends webhook deliveries to the destination URL configured by the webhook owner.

Use this Overlay to remove the webhook operation from the specification you give to your client generator.

```yaml
overlay: 1.1.0
info:
  title: REST-only client generation
  version: 1.0.0
actions:
  - target: $.webhooks
    remove: true
```

Add `--remove-unused-components` to the `bundle` command below to remove components that the remaining operations no longer reference. Use the original specification when validating webhook deliveries.

## Build and verify

Build `openapi.custom.yaml` with your chosen Overlay, then lint the generated specification:

```sh
npx --yes @redocly/cli@2.79.0 bundle openapi.base.yaml \
  --config redocly.yaml \
  --overlay custom.overlay.yaml \
  --output openapi.custom.yaml

npx --yes @redocly/cli@2.79.0 lint openapi.custom.yaml \
  --config redocly.yaml
```

Compare `openapi.custom.yaml` with `openapi.base.yaml` to verify that the Overlay applied the intended changes. Then use `openapi.custom.yaml` as the input to your generator or response validator.

Redocly's lint command checks the generated OpenAPI specification against configured rules. Linting does not verify that the schemas match responses from your installation or that your generator produces usable client code. Validate representative API responses against the customized schemas, and generate and compile your client with your chosen generator and options.

When writing or combining Overlays:

- Overlay actions run in the listed order. An `update` action merges objects and appends array elements. To replace an entire schema or an array such as `type`, `required`, or `oneOf`, first remove the existing schema or array, then add the replacement by updating the parent object.
- Write `target` JSONPath expressions against the bundled OpenAPI specification. Use bracket notation for component names containing a dot, such as `issue.summary`, as shown in the plugin example.
- When you specify multiple `--overlay` options, Redocly applies the Overlays in that order. Review the combined result, especially if one Overlay narrows a type and another relaxes the same constraint.

## Update the base specification

Keep the Overlay and a record of the base release tag, asset filename, CLI version, and generator options together in your project. When adopting another release:

1. Keep copies of your current base and customized specifications before downloading the new base asset.
2. Check that every Overlay action's `target` still matches the intended nodes and that each customization still matches your installation and generator requirements.
3. Rebuild and lint the customized specification. Compare the new output with both the new base and your previous customized specification.
4. Recheck representative API responses against the new customized schemas, then regenerate and compile your client as needed.

Component names and references can affect generated model names and code structure even when the accepted JSON values remain the same.

## References

- [OpenAPI Overlay Specification 1.1.0](https://spec.openapis.org/overlay/v1.1.0.html)
- [Apply Overlays with Redocly CLI](https://redocly.com/docs/cli/guides/apply-overlays)
