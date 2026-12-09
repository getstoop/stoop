import {
  createClient,
  createContextKey,
  createContextValues,
  type Interceptor,
} from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";
import { AuthService } from "../gen/stoop/auth/v1/auth_pb";
import { ChatService } from "../gen/stoop/chat/v1/chat_pb";
import { FileService } from "../gen/stoop/files/v1/files_pb";
import { InstanceService } from "../gen/stoop/instance/v1/instance_pb";
import { IntegrationService } from "../gen/stoop/integrations/v1/integrations_pb";
import { VoiceService } from "../gen/stoop/voice/v1/voice_pb";
import { askToConfirm, needsConfirming } from "./askToConfirm";
import { emailRequiredRefusal, needsEmail } from "./emailRequired";
import { serverOrigin } from "./origin";

// Set on a call whose page offers "Confirm it's you" itself (the email
// step), so the dialog below does not ask a second time.
const confirmsInPlace = createContextKey(false);
export const confirmInPlace = () =>
  createContextValues().set(confirmsInPlace, true);

// A change refused for want of a recent sign-in (a Server admin action,
// say) offers "Confirm it's you" from wherever it was made. A refusal for
// want of an email address asks who the person is again, which brings up
// the email step. The error still reaches the caller, which shows it as it
// would any other.
function watchRefusals(): Interceptor {
  return (next) => async (req) => {
    try {
      return await next(req);
    } catch (err) {
      if (needsConfirming(err) && !req.contextValues.get(confirmsInPlace)) {
        void askToConfirm();
      }
      if (needsEmail(err)) emailRequiredRefusal();
      throw err;
    }
  };
}

// The session rides an HttpOnly cookie, so requests need credentials
// included.
const transport = createConnectTransport({
  baseUrl: serverOrigin(),
  fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
  interceptors: [watchRefusals()],
});

export const authClient = createClient(AuthService, transport);
export const chatClient = createClient(ChatService, transport);
export const filesClient = createClient(FileService, transport);
export const instanceClient = createClient(InstanceService, transport);
export const integrationsClient = createClient(IntegrationService, transport);
export const voiceClient = createClient(VoiceService, transport);
