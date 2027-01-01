import {
  ACOFrontmatterSchema,
  CollectionFrontmatterSchema,
  ContainerFrontmatterSchema,
  SPEC_VERSION,
} from "@atomic-content-protocol/core";
import { z } from "zod";

const SITE = "https://www.atomiccontentprotocol.org";

const SCHEMAS = {
  aco: { title: "Atomic Content Object frontmatter", schema: ACOFrontmatterSchema },
  container: { title: "Container frontmatter", schema: ContainerFrontmatterSchema },
  collection: { title: "Collection frontmatter", schema: CollectionFrontmatterSchema },
};

/** The published JSON Schemas, by path under `public/`. `npm run schemas` writes them; a test keeps them current. */
export function jsonSchemas(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(SCHEMAS).map(([name, { title, schema }]) => {
      const path = `schema/${SPEC_VERSION}/${name}.schema.json`;
      const { $schema, ...rest } = z.toJSONSchema(schema, { io: "input", target: "draft-2020-12" });
      const document = {
        $schema,
        $id: `${SITE}/${path}`,
        title,
        $comment: `Checks shape only. The rules a schema cannot express are in ${SITE}/spec/implement/`,
        ...rest,
      };
      return [path, `${JSON.stringify(document, null, 2)}\n`];
    })
  );
}
