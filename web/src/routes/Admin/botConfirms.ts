import { confirm } from "../../stores/dialogs";

// The questions asked before a bot or its token goes. Deactivating a
// bot is for good: the server refuses to bring one back.

export const confirmDeactivateBot = (name: string) =>
  confirm({
    title: `Deactivate ${name}?`,
    body: "Every token and webhook it has stops working, and it can't be reactivated: this can't be undone. Its messages stay.",
    action: "Deactivate",
    danger: true,
  });

export const confirmRevokeToken = (name: string) =>
  confirm({
    title: `Revoke “${name}”?`,
    body: "Anything using it stops working straight away.",
    action: "Revoke",
    danger: true,
  });
