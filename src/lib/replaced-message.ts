import type { Message } from "@langchain/langgraph-sdk";

// Regenerate and edit put the old message's removal in the run's input, so it is
// written by the run's first step. The thread's messages are rebuilt on read by
// replaying the writes along a checkpoint's parents (langgraph's DeltaChannel): a
// removal written later in a run is lost when the thread is forked again from
// before it, and the old message comes back beside its replacement. One written
// with the input stays on every later fork.
export function removal(id: string): Message {
  return { type: "remove", id, content: "" } as Message;
}

// The messages shown while the run starts: the old one already gone.
export function without(messages: Message[] | undefined, id: string): Message[] {
  return (messages ?? []).filter((m) => m.id !== id);
}
