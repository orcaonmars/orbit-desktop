// The app's own code that the flow host runs, so a flow can't pass on a copy of it.
export * from '../../src/main/phone';
export { ComposerDrafts } from '../../src/main/composer-drafts';
export { restoreFollowUps, returnFollowUp, sentByHand, setQueue, takeFollowUp } from '../../src/main/follow-ups';
export { decodeHistory } from '../../src/main/history-codec';
