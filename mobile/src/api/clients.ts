import { type Client, createClient, type Interceptor } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";
import { AuthService } from "@stoop/gen/stoop/auth/v1/auth_pb";
import { ChatService } from "@stoop/gen/stoop/chat/v1/chat_pb";
import { FileService } from "@stoop/gen/stoop/files/v1/files_pb";
import { IntegrationService } from "@stoop/gen/stoop/integrations/v1/integrations_pb";
import { InstanceService } from "@stoop/gen/stoop/instance/v1/instance_pb";
import { PushService } from "@stoop/gen/stoop/push/v1/push_pb";
import { VoiceService } from "@stoop/gen/stoop/voice/v1/voice_pb";
import { emailHeldInterceptor } from "./emailHeld";
import { fetchWithoutCookies } from "./fetch";

// Unlike web's transport (web/src/api/clients.ts) there is no cookie: a
// signed-in call carries its session as a bearer token, which the server
// takes everywhere a cookie works (identity.md → Sessions). Binary
// format, so a call goes through the protobuf runtime the way every
// later call will.
//
// The app talks to more than one server, so a client is made for the
// origin it is given, and the session it signs in with, rather than once
// for the app.
function transport(origin: string, token?: string) {
  const bearer: Interceptor = (next) => (req) => {
    req.header.set("Authorization", `Bearer ${token}`);
    return next(req);
  };
  return createConnectTransport({
    baseUrl: origin,
    useBinaryFormat: true,
    // A signed-in call refused for want of an email address brings up
    // the server's email step (api/emailHeld.ts).
    interceptors: token ? [bearer, emailHeldInterceptor(origin)] : [],
    fetch: fetchWithoutCookies,
  });
}

// Without a token for what the server tells anyone (its status, read
// before sign-in); with one for what it tells only an account
// (ListInstanceAdmins, api/admins.ts).
export function instanceClient(origin: string, token?: string): Client<typeof InstanceService> {
  return createClient(InstanceService, transport(origin, token));
}

export function authClient(origin: string, token?: string): Client<typeof AuthService> {
  return createClient(AuthService, transport(origin, token));
}

export function chatClient(origin: string, token?: string): Client<typeof ChatService> {
  return createClient(ChatService, transport(origin, token));
}

export function integrationsClient(origin: string, token: string): Client<typeof IntegrationService> {
  return createClient(IntegrationService, transport(origin, token));
}

export function filesClient(origin: string, token: string): Client<typeof FileService> {
  return createClient(FileService, transport(origin, token));
}

export function voiceClient(origin: string, token: string): Client<typeof VoiceService> {
  return createClient(VoiceService, transport(origin, token));
}

export function pushClient(origin: string, token: string): Client<typeof PushService> {
  return createClient(PushService, transport(origin, token));
}
