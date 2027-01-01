# How the spec changes

This covers the Atomic Content Object spec: the pages under [`apps/website/src/content/docs/spec/`](apps/website/src/content/docs/spec/), the JSON Schemas and the test cases. Changes to the libraries alone are ordinary pull requests.

## Who decides

Stacks, Inc maintains the spec and makes the final decision. Stacklist, its product, is the main user of the format today, so this is not neutral governance and we do not call it that.

When two organisations other than Stacks, Inc use the spec in production, we will move to a group where Stacks, Inc does not hold a majority.

## Proposing a change

Anyone can.

1. **Open an issue** that says what you cannot do today, with a real example. A problem is more useful than a finished design.
2. **Discussion happens on the issue,** in public. If we discuss a change elsewhere, we write the result there.
3. **Open a pull request** with the spec text, and the schema and test cases it changes.
4. **It stays open for at least 14 days** before it is merged, so others can object. Fixes to wording that change no behaviour do not wait.
5. **The decision and its reason** are written on the pull request, including when the answer is no.

## What a change needs

- A real use, not only a possible one.
- Test cases that fail without it.
- Two implementations that pass those cases, before the version is published. Ours count, in different languages, until others exist.
- No break within a major version. See [what a version number promises](https://www.atomiccontentprotocol.org/spec/versions/).

## Your own fields

You do not need permission to add fields. Readers ignore what they do not know. To avoid a clash with a later version, start the name with `x-`, as extension relationship types do.

## License

The spec, schemas, test cases and code are under [Apache-2.0](LICENSE), and so are contributions to them. Nobody needs our permission or a membership to implement the spec.
