export function chatEncryptionStatus(threadType) {
  if (threadType === "direct") return {
    encrypted: true,
    label: "Direct · new messages are E2EE",
    description: "Older messages may predate encryption and remain plaintext.",
  };
  if (threadType === "group") return { encrypted: false, label: "Group · not end-to-end encrypted" };
  if (threadType === "channel") return { encrypted: false, label: "Channel · not end-to-end encrypted" };
  return { encrypted: false, label: "Select a conversation" };
}
