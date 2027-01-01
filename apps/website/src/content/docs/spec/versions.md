---
title: Versions and changes
description: Which spec version is current, what each one changed, and how changes are decided.
---

The current spec version is **0.3**. It is the value of `acp_version` in an object, and it moves separately from the versions of our npm packages.

## What each version changed

| Version | Date | Change |
|---|---|---|
| 0.3 | 2027-01-01 | Added [receipts](/spec/aco/#317-receipts) (`receipts`, `facts`, `receipts_version`) and [trust fields](/spec/aco/#318-trust) (`attested_by`, `first_party`, `checks`, `corrections`). All are optional. |
| 0.2 | 2026 | `object_type: "card"` became `"aco"`. `api_readable` was removed. |
| 0.1 | | The first draft. |

**Every 0.2 object is a valid 0.3 object.** Receipts and trust fields were in use before this version had its own number, so some objects that say `"0.2"` carry them. Read those fields by their presence, whatever `acp_version` says.

## What a version number promises

- **A new minor version only adds.** From 0.3 on, 0.4 may add optional fields and values to open sets. It will not remove or rename a field, make an optional field required, or change what a field means.
- **Anything else needs a new major version,** with a way to convert old objects.
- **Readers ignore what they do not know** and never refuse an object for having a later version.
- **Schemas and test cases are published per version,** at an address that contains the version. Once a later version is out, the earlier files stay as they are.

## How changes are decided

The short version: proposals are public, anyone can make one, and Stacks, Inc decides today. The full rules are in [GOVERNANCE.md](https://github.com/atomic-content-protocol/sdk/blob/main/GOVERNANCE.md).
