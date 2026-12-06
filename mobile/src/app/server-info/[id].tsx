import { Redirect, useLocalSearchParams } from "expo-router";
import ServerInfo from "../../screens/ServerInfo";
import { useServer } from "../../servers";
import { sessionKey } from "../../servers/sessionKey";

// /server-info/<id>, from a server's menu on the You tab. Outside
// /s/<id>, as /theme is: the server it is about need not be the one the
// app is on. An ID this app doesn't have (the server removed since)
// goes back to the start. Made anew for a new sign-in to the server,
// which may be another account's.
export default function ServerInfoRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const server = useServer(id);
  if (!server) return <Redirect href="/" />;
  return <ServerInfo key={sessionKey(server)} server={server} />;
}
