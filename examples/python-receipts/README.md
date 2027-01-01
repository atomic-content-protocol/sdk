# Check receipts in Python

A receipt checker in one file, `receipts.py`, with no dependencies and none of this repository's TypeScript. It shows that the [spec](https://www.atomiccontentprotocol.org/spec/implement/) is enough to check a receipt in another language.

```bash
python3 run_cases.py
```

This runs the published hash, receipt, recheck and fact cases. CI runs it too. It does not validate whole objects: use the [JSON Schema](https://www.atomiccontentprotocol.org/schema/0.3/aco.schema.json) for that. It does not fetch pages: `recheck` takes the text you read.

It was written by the same people as the TypeScript libraries, so it is a second implementation, not an independent one.
