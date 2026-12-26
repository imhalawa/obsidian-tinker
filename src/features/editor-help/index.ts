export { createErrorExtension } from './error-extension';
export type { ErrorExtensionOptions } from './error-extension';
export { createDocsExtension } from './docs-extension';
export type { DocsExtension, DocsExtensionOptions } from './docs-extension';
export { createSignatureExtension } from './signature-extension';
export type { SignatureExtension, SignatureExtensionOptions } from './signature-extension';
export type { CursorAction } from './live-editors';
export { blockCompletion } from './block-completion';
export type { BlockCompletionSettings } from './block-completion';
export { blockContext } from './block-context';
export type { BlockContext } from './block-context';
export { combineSources } from './combine-sources';
export { createJavaSource } from './java-source';
export type {
	AddedLines,
	CompletionAnswer,
	CompletionItem,
	CompletionRequest,
	CompletionSource,
} from './completion-source';
export { wordsSource, wordStartBefore } from './words-source';
