import { EmbeddingTable } from "./schema.sql"
import { Vector } from "./vector"
import { Database } from "../storage/db"
import { Filesystem } from "../util/filesystem"
import { Glob } from "../util/glob"
import { Hash } from "../util/hash"
import { Log } from "../util/log"
import { Instance } from "../project/instance"
import { Provider } from "../provider/provider"
import { Config } from "../config/config"
import { eq, and } from "drizzle-orm"
import chokidar from "chokidar"
import path from "path"

const log = Log.create({ service: "indexer" })

export namespace IndexerService {
  let watcherInstance: any

  export async function start() {
    log.info("starting indexer service", { directory: Instance.directory })
    
    // Initial scan
    await scan()

    // Watch for changes
    watcherInstance = chokidar.watch(Instance.directory, {
      ignored: [/(^|[\/\\])\../, "**/node_modules/**", "**/.git/**"],
      persistent: true,
      ignoreInitial: true,
    })

    watcherInstance.on("add", (path: string) => indexFile(path))
    watcherInstance.on("change", (path: string) => indexFile(path))
    watcherInstance.on("unlink", (path: string) => removeFile(path))
    watcherInstance.on("error", (err: any) => log.error("watcher error", { error: err }))
  }

  export async function stop() {
    await watcherInstance?.close()
    watcherInstance = undefined
  }

  async function scan() {
    const files = await Glob.scan("**/*.{ts,js,py,go,rs,cpp,h,java,c,m,mm,kt,swift,php,rb,sh,md}", {
      cwd: Instance.directory,
      absolute: true,
      include: "file",
    })

    const filtered = files.filter(f => !f.includes("node_modules") && !f.includes(".git"))
    
    for (const file of filtered) {
      await indexFile(file)
    }
  }

  async function indexFile(filepath: string) {
    try {
      const content = await Filesystem.readText(filepath)
      const hash = Hash.fast(content)
      
      const existing = Database.use(tx => 
        tx.select()
          .from(EmbeddingTable)
          .where(and(eq(EmbeddingTable.project_id, Instance.project.id), eq(EmbeddingTable.filepath, filepath)))
          .limit(1)
          .get()
      )

      if (existing && existing.hash === hash) return

      // Remove old chunks
      await removeFile(filepath)

      // Get embedding model
      const config = await Config.get()
      const modelStr = config.agent?.["primary"]?.model || config.model
      if (!modelStr) return

      const { providerID, modelID } = Provider.parseModel(modelStr)
      const model = await Provider.getModel(providerID, modelID)

      const chunks = chunkText(content)
      const embeddings = await Vector.generateEmbeddings(chunks, model)

      Database.use(tx => {
        for (let i = 0; i < chunks.length; i++) {
          tx.insert(EmbeddingTable).values({
            project_id: Instance.project.id,
            filepath,
            chunk_index: i,
            content: chunks[i],
            embedding: embeddings[i].buffer as any,
            hash,
          }).run()
        }
      })
      
      log.debug("indexed file", { filepath, chunks: chunks.length })
    } catch (e) {
      log.error("failed to index file", { filepath, error: e })
    }
  }

  async function removeFile(filepath: string) {
    Database.use(tx => 
      tx.delete(EmbeddingTable)
        .where(and(eq(EmbeddingTable.project_id, Instance.project.id), eq(EmbeddingTable.filepath, filepath)))
        .run()
    )
  }

  function chunkText(text: string, size: number = 1000): string[] {
    const lines = text.split("\n")
    const chunks: string[] = []
    let current: string[] = []
    let length = 0

    for (const line of lines) {
      current.push(line)
      length += line.length
      if (length >= size) {
        chunks.push(current.join("\n"))
        // Overlap for better context
        current = current.slice(Math.floor(current.length / 2))
        length = current.join("\n").length
      }
    }

    if (current.length > 0) {
      chunks.push(current.join("\n"))
    }

    return chunks
  }
}
