import { sqliteTable, text, integer, index, blob } from "drizzle-orm/sqlite-core"
import { Timestamps } from "../storage/schema.sql"
import { ProjectTable } from "../project/project.sql"

export const EmbeddingTable = sqliteTable(
  "embedding",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    project_id: text()
      .notNull()
      .references(() => ProjectTable.id, { onDelete: "cascade" }),
    filepath: text().notNull(),
    chunk_index: integer().notNull(),
    content: text().notNull(),
    embedding: blob().notNull(), // Float32Array as Buffer
    hash: text().notNull(), // To check if chunk needs update
    ...Timestamps,
  },
  (table) => [
    index("embedding_project_filepath_idx").on(table.project_id, table.filepath),
    index("embedding_hash_idx").on(table.hash),
  ],
)
