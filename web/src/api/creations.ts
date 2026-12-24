import type { MessageInitShape } from "@bufbuild/protobuf";
import type { RunCreationRequestSchema } from "../gen/stoop/chat/v1/chat_pb";
import { notice } from "../stores/dialogs";
import { holdRow, isLive, jumpToLatest } from "./channelLog";
import { chatClient } from "./clients";
import { errorText } from "./errors";

type Request = MessageInitShape<typeof RunCreationRequestSchema> & {
  operation: "generate" | "previous" | "preview" | "publish" | "play" | "view";
  channelId: string;
};

export async function runCreation(request: Request, signal?: AbortSignal) {
  const result = await chatClient.runCreation(request, {
    signal,
    timeoutMs: request.operation === "generate" ? 310_000 : 15_000,
  });
  const { message } = result;
  if (message) {
    const view = { channelId: request.channelId };
    if (!request.messageId && !isLive(view)) {
      jumpToLatest(view).catch((err) =>
        notice({
          title: "Couldn't show the new creation",
          body: errorText(err),
        }),
      );
    } else {
      holdRow(request.channelId, message);
    }
  }
  return result;
}
