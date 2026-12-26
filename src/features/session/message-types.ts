/** Largest line a driver may send, in UTF-16 characters, not bytes: 8 Mi characters, up to 24 MiB of UTF-8. */
export const MAX_MESSAGE_LENGTH = 8 * 1024 * 1024;

/** Maps a type such as `text/plain` or `image/png` to its data. Kept as data only. */
export type Bundle = Readonly<Record<string, string>>;

/** Messages from Tinker to a driver. */
export type ToDriverMessage =
	| { readonly type: 'run'; readonly id: string; readonly code: string }
	| { readonly type: 'input'; readonly text: string }
	| { readonly type: 'end-input' }
	| { readonly type: 'interrupt' };

/** Messages from a driver to Tinker. */
export type FromDriverMessage =
	| { readonly type: 'ready' }
	| { readonly type: 'out'; readonly stream: 'stdout' | 'stderr'; readonly text: string }
	| { readonly type: 'need-input' }
	| { readonly type: 'value'; readonly bundle: Bundle }
	| { readonly type: 'show'; readonly bundle: Bundle }
	| { readonly type: 'clear' }
	| {
			readonly type: 'error';
			readonly kind: string;
			readonly line?: number;
			readonly text: string;
	  }
	| {
			readonly type: 'done';
			readonly id?: string;
			readonly ok: boolean;
			readonly n?: number;
			readonly ms?: number;
	  };

export type RejectReason = 'too-long' | 'not-json' | 'bad-shape' | 'unknown-type' | 'bad-text';

export type ParseResult =
	| { readonly ok: true; readonly message: FromDriverMessage }
	| { readonly ok: false; readonly reason: RejectReason };
