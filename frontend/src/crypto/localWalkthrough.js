// Keep the application inspector connected to the same opt-in state that the
// packaged SDK uses during real message encryption/decryption.
export {
  startLocalWalkthrough,
  clearLocalWalkthrough,
  isLocalWalkthroughActive,
  subscribeLocalWalkthrough,
} from '@quantx/pqc-sdk';
