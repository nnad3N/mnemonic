import * as v from "valibot";

import * as Kit from "@/lib/kit";

const SkippableStreamDelta = Kit.literals.from()([
  "reasoning-delta",
  "text-delta",
  "tool-call-delta",
]);

const streamEventSchema = v.looseObject({
  type: v.optional(v.string()),
  data: v.optional(
    v.looseObject({
      type: v.optional(v.string()),
      payload: v.optional(
        v.looseObject({
          output: v.optional(
            v.looseObject({
              type: v.optional(v.string()),
            }),
          ),
        }),
      ),
    }),
  ),
});

/**
 * Token deltas are live-only. Replaying them from Redis rebuilds tens of thousands of
 * JSON objects on reconnect; start/end and tool call/result events are enough.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Mastra cache/pubsub hands opaque events.
export const isSkippableStreamDelta = (value: unknown): boolean => {
  const parsed = v.safeParse(streamEventSchema, value);

  if (!parsed.success) {
    return false;
  }

  const { data, type } = parsed.output;

  if (data?.type !== undefined && SkippableStreamDelta.is(data.type)) {
    return true;
  }

  if (data?.type === "tool-output") {
    const nestedType = data.payload?.output?.type;
    return nestedType !== undefined && SkippableStreamDelta.is(nestedType);
  }

  return type !== undefined && SkippableStreamDelta.is(type);
};
