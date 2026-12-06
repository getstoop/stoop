import type { QueryClient } from "@tanstack/react-query";
import { authClient } from "./clients";
import { deleteAllDrafts } from "./drafts";

// Ends the session on this device. The caller goes to /login afterwards.
export async function logout(queryClient: QueryClient) {
  await authClient.logout({});
  // Signed out on this device: its drafts go too, once the server has
  // agreed, so a refused logout leaves them alone.
  deleteAllDrafts();
  queryClient.clear();
}
