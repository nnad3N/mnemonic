import { toAISdkStream } from "@mastra/ai-sdk";
import { globalRunRegistry } from "@mastra/core/agent/durable";
import type { DurableAgentStreamResult } from "@mastra/core/agent/durable";
import type { InferUIMessageChunk } from "ai";
import { createUIMessageStream } from "ai";
import { Result } from "better-result";
import { and, eq, inArray } from "drizzle-orm";
import * as v from "valibot";

import { threadReply, threadRun } from "@/db/schema.server";
import type { DbKit } from "@/lib/db-kit.server";
import type { DurableAgentsKit, RunTiming } from "@/lib/durable-agents-kit.server";
import type { Kits } from "@/lib/kit";
import * as Kit from "@/lib/kit";
import type { SafeId } from "@/lib/safe-id";
import type { MnemonicToolName } from "@/mastra/mnemonic-tool-types.server";
import { createNoteOutputSchema } from "@/mastra/tools/create-note-tool.server";
import { updateNoteOutputSchema } from "@/mastra/tools/update-note-tool.server";
import type { ThreadUIMessage, WorkTiming } from "@/routes/_protected.chat.$threadId/-thread-types";

type Run = {
  runId: SafeId<"run">;
  threadId: string;
  userId: SafeId<"user">;
};

type ReconcileRunsCtx = Kits<[DbKit, DurableAgentsKit]>;

type IsRunAlive = (runId: string) => boolean;

/** In-process durable driver only. Orphaned workflow snapshots are not alive. */
export const isRunAliveInProcess: IsRunAlive = (runId) => globalRunRegistry.has(runId);

export const closeOpenWorkTimings = (
  workTimings: WorkTiming[],
  endedAt = Temporal.Now.instant().toString(),
): WorkTiming[] => {
  if (workTimings.every((work) => work.endedAt !== undefined)) {
    return workTimings;
  }

  return workTimings.map((work) => (work.endedAt !== undefined ? work : { ...work, endedAt }));
};

type ReconcileRunsInput = {
  isRunAlive?: IsRunAlive;
  runs: Run[];
};

/**
 * A run that dies with its process never reaches its terminal callback, so its row stays
 * `running` with nothing left to flip it. Settled at read time rather than by a boot job so
 * nothing depends on a process outliving anything. Returns the run ids it interrupted.
 *
 * Alive means an in-process registry entry. `listActiveRuns()` lists orphaned snapshots and must
 * not be treated as live.
 */
export const reconcileRuns = Kit.gen(async function* (
  ctx: ReconcileRunsCtx,
  { isRunAlive = isRunAliveInProcess, runs }: ReconcileRunsInput,
) {
  if (runs.length === 0) {
    return Result.ok([]);
  }

  const dead = runs.filter((run) => !isRunAlive(run.runId));

  if (dead.length === 0) {
    return Result.ok([]);
  }

  // A run that settled between the DB read and here already wrote its own status.
  const interrupted = yield* await ctx.db.run((db) =>
    db
      .update(threadRun)
      .set({ status: "interrupted", finishedAt: new Date() })
      .where(
        and(
          inArray(
            threadRun.runId,
            dead.map((run) => run.runId),
          ),
          eq(threadRun.status, "running"),
        ),
      )
      .returning({ runId: threadRun.runId, threadId: threadRun.threadId }),
  );

  if (interrupted.length === 0) {
    return Result.ok([]);
  }

  const interruptedThreadIds = interrupted.map(({ threadId }) => threadId);
  const replies = yield* await ctx.db.run((db) =>
    db
      .select({
        userMessageId: threadReply.userMessageId,
        workTimings: threadReply.workTimings,
      })
      .from(threadReply)
      .where(inArray(threadReply.threadId, interruptedThreadIds)),
  );

  const endedAt = Temporal.Now.instant().toString();

  for (const reply of replies) {
    const workTimings = closeOpenWorkTimings(reply.workTimings, endedAt);

    if (workTimings === reply.workTimings) {
      continue;
    }

    (
      await ctx.db.run((db) =>
        db
          .update(threadReply)
          .set({ workTimings })
          .where(eq(threadReply.userMessageId, reply.userMessageId)),
      )
    ).tapError(console.error);
  }

  for (const run of runs) {
    if (interrupted.some(({ runId }) => runId === run.runId)) {
      (
        await ctx.durableAgents.publishRunEvent({
          ...run,
          status: "interrupted",
        })
      ).tapError(console.error);
    }
  }

  return Result.ok(interrupted.map(({ runId }) => runId));
});

const UPDATE_NOTE = "updateNote" satisfies MnemonicToolName;
const CREATE_NOTE = "createNote" satisfies MnemonicToolName;

type NoteToolCall = typeof UPDATE_NOTE | typeof CREATE_NOTE;

const trackSavedNote = (
  chunk: InferUIMessageChunk<ThreadUIMessage>,
  noteToolCalls: Map<string, NoteToolCall>,
): { type: "created" | "updated"; noteId: string } | undefined => {
  if (chunk.type === "tool-input-available") {
    if (chunk.toolName === UPDATE_NOTE) {
      noteToolCalls.set(chunk.toolCallId, UPDATE_NOTE);
    }

    if (chunk.toolName === CREATE_NOTE) {
      noteToolCalls.set(chunk.toolCallId, CREATE_NOTE);
    }

    return;
  }

  if (chunk.type !== "tool-output-available") {
    return;
  }

  const call = noteToolCalls.get(chunk.toolCallId);

  if (!call) {
    return;
  }

  noteToolCalls.delete(chunk.toolCallId);

  if (call === CREATE_NOTE) {
    const output = v.safeParse(createNoteOutputSchema, chunk.output);

    if (!output.success) {
      return;
    }

    return { type: "created", noteId: output.output.noteId };
  }

  const output = v.safeParse(updateNoteOutputSchema, chunk.output);

  if (!output.success || output.output.type !== "updated") {
    return;
  }

  return { type: "updated", noteId: output.output.noteId };
};

// Work only ever opens or closes, in order, so the count of both is the clock's position.
const countWorkSteps = (timing: RunTiming): number =>
  timing.workTimings.reduce((steps, work) => steps + (work.endedAt ? 2 : 1), 0);

type ToThreadUIStreamInput = {
  cleanup: () => void;
  lastMessageId?: string;
  originalMessages?: ThreadUIMessage[];
  output: DurableAgentStreamResult["output"];
  timing?: RunTiming;
};

export const toThreadUIStream = ({
  cleanup,
  lastMessageId,
  originalMessages,
  output,
  timing,
}: ToThreadUIStreamInput) =>
  createUIMessageStream<ThreadUIMessage>({
    originalMessages,
    execute: async ({ writer }) => {
      const stream = toAISdkStream(output, {
        from: "agent",
        version: "v6",
        lastMessageId,
        sendReasoning: true,
        sendSources: true,
      });

      // The recorder moves the clock as soon as a chunk is published; the matching UI part
      // arrives here a tick later, so the metadata always follows the part that caused it.
      let sentSteps = 0;
      const noteToolCalls = new Map<string, NoteToolCall>();

      try {
        for await (const part of stream) {
          // SAFETY: Mastra stream chunks match InferUIMessageChunk<ThreadUIMessage> for this writer.
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          const chunk = part as InferUIMessageChunk<ThreadUIMessage>;

          writer.write(chunk);

          const savedNote = trackSavedNote(chunk, noteToolCalls);

          if (savedNote) {
            writer.write({
              type: `data-note-${savedNote.type}`,
              data: { noteId: savedNote.noteId },
              transient: true,
            });
          }

          if (!timing) continue;

          const steps = countWorkSteps(timing);
          if (steps === sentSteps) continue;

          sentSteps = steps;
          writer.write({
            type: "message-metadata",
            messageMetadata: {
              type: "assistant",
              workTimings: timing.workTimings.map((work) => ({ ...work })),
            },
          });
        }
      } finally {
        // The loop only ends once the run's topic is terminal (the writer swallows a gone
        // client), and Mastra's own delayed cleanup clears the topic without unsubscribing,
        // leaking a Redis reader per run.
        cleanup();
      }
    },
  });
