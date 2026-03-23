import z from "zod"
import { Tool } from "./tool"
import DESCRIPTION from "./semantic_search.txt"
import { Vector } from "../index/vector"
import { Config } from "../config/config"
import { Log } from "../util/log"

const log = Log.create({ service: "semantic_search" })

export const SemanticSearchTool = Tool.define("semantic_search", {
  description: DESCRIPTION,
  parameters: z.object({
    query: z.string().describe("Semantic search query (e.g., 'how does authentication work?')"),
  }),
  async execute(params, ctx) {
    await ctx.ask({
      permission: "codesearch",
      patterns: [params.query],
      always: ["*"],
    })

    const config = await Config.get()
    // @ts-ignore
    const model = config.agent?.["primary"]?.model || config.model
    
    if (!model) {
        return {
            output: "Error: No embedding model configured.",
            title: `Semantic search: ${params.query}`,
            metadata: { count: 0 }
        }
    }

    try {
        const results = await Vector.search(params.query, model)
        
        if (results.length === 0) {
            return {
                output: "No relevant code snippets found in the local index.",
                title: `Semantic search: ${params.query}`,
                metadata: { count: 0 }
            }
        }

        const output = results
            .map(r => `### ${r.filepath} (Similarity: ${r.score.toFixed(2)})\n\n${r.content}`)
            .join("\n\n---\n\n")

        return {
            output,
            title: `Semantic search: ${params.query}`,
            metadata: {
                count: results.length
            }
        }
    } catch (e) {
        log.error("semantic search failed", { error: e })
        return {
            output: `Search failed: ${e instanceof Error ? e.message : String(e)}`,
            title: `Semantic search: ${params.query}`,
            metadata: { count: 0 }
        }
    }
  },
})
