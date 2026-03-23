import { Provider } from "../provider/provider"
import { embed, embedMany } from "ai"
import { Log } from "../util/log"
import { Database } from "../storage/db"
import { EmbeddingTable } from "./schema.sql"
import { eq, and } from "drizzle-orm"
import { Instance } from "../project/instance"

const log = Log.create({ service: "vector" })

export namespace Vector {
  export interface SearchResult {
    filepath: string
    content: string
    score: number
  }
  export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
    let dot = 0
    let mA = 0
    let mB = 0
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i]
      mA += a[i] * a[i]
      mB += b[i] * b[i]
    }
    mA = Math.sqrt(mA)
    mB = Math.sqrt(mB)
    return dot / (mA * mB)
  }

  export async function generateEmbedding(text: string, model: Provider.Model): Promise<Float32Array> {
    const provider = await Provider.getProvider(model.providerID)
    // @ts-ignore - The AI SDK provider object may have different methods depending on the backend
    const embeddingModel = provider.textEmbeddingModel?.(model.api.id) || provider.embedding?.(model.api.id)
    
    if (!embeddingModel) {
      throw new Error(`Provider ${model.providerID} does not support embeddings for model ${model.api.id}`)
    }

    const { embedding } = await embed({
      model: embeddingModel,
      value: text,
    })

    return new Float32Array(embedding)
  }

  export async function generateEmbeddings(texts: string[], model: Provider.Model): Promise<Float32Array[]> {
    const provider = await Provider.getProvider(model.providerID)
     // @ts-ignore
    const embeddingModel = provider.textEmbeddingModel?.(model.api.id) || provider.embedding?.(model.api.id)
    
    if (!embeddingModel) {
      throw new Error(`Provider ${model.providerID} does not support embeddings for model ${model.api.id}`)
    }

    const { embeddings } = await embedMany({
      model: embeddingModel,
      values: texts,
    })

    return embeddings.map(e => new Float32Array(e))
  }

  export async function search(query: string, model: Provider.Model, limit: number = 5): Promise<SearchResult[]> {
    const qv = await generateEmbedding(query, model)
    
    // In a real vector DB, this would be an ANN search.
    // Here we do a linear scan (brute force) which is fine for small repositories.
    const chunks = Database.use(tx => 
      tx.select()
        .from(EmbeddingTable)
        .where(eq(EmbeddingTable.project_id, Instance.project.id))
        .all()
    )

    const results: SearchResult[] = chunks.map(chunk => {
      const cv = new Float32Array(chunk.embedding as ArrayBuffer)
      return {
        filepath: chunk.filepath,
        content: chunk.content,
        score: cosineSimilarity(qv, cv),
      }
    })

    return results
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
  }
}
