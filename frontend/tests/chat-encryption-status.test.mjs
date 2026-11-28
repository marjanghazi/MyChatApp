import assert from "node:assert/strict";
import { chatEncryptionStatus } from "../src/components/chatwindow/chatEncryptionStatus.mjs";

assert.deepEqual(chatEncryptionStatus("direct"), {
  encrypted: true,
  label: "Direct · new messages are E2EE",
  description: "Older messages may predate encryption and remain plaintext.",
});
for (const type of ["group", "channel"]) {
  const status = chatEncryptionStatus(type);
  assert.equal(status.encrypted, false, `${type} content must not be labelled end-to-end encrypted`);
  assert.match(status.label, /not end-to-end encrypted/);
}
assert.equal(chatEncryptionStatus(null).encrypted, false);
console.log("PASS: only direct messages are labelled end-to-end encrypted");
