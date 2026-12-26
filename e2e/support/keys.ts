/** The modifier bits the browser's input protocol uses. */
const MODIFIER_BITS = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;

export interface KeyPress {
	key: string;
	code: string;
	keyCode: number;
	/** What the key types when no shortcut modifier is held, or null for a key that types nothing. */
	text: string | null;
	modifiers: number;
}

const NAMED: Record<string, { code: string; keyCode: number; text: string | null }> = {
	Enter: { code: 'Enter', keyCode: 13, text: '\r' },
	Backspace: { code: 'Backspace', keyCode: 8, text: null },
	Delete: { code: 'Delete', keyCode: 46, text: null },
	Escape: { code: 'Escape', keyCode: 27, text: null },
	Tab: { code: 'Tab', keyCode: 9, text: null },
	ArrowLeft: { code: 'ArrowLeft', keyCode: 37, text: null },
	ArrowUp: { code: 'ArrowUp', keyCode: 38, text: null },
	ArrowRight: { code: 'ArrowRight', keyCode: 39, text: null },
	ArrowDown: { code: 'ArrowDown', keyCode: 40, text: null },
	Home: { code: 'Home', keyCode: 36, text: null },
	End: { code: 'End', keyCode: 35, text: null },
	PageUp: { code: 'PageUp', keyCode: 33, text: null },
	PageDown: { code: 'PageDown', keyCode: 34, text: null },
	F1: { code: 'F1', keyCode: 112, text: null },
	'[': { code: 'BracketLeft', keyCode: 219, text: '[' },
	']': { code: 'BracketRight', keyCode: 221, text: ']' },
	'/': { code: 'Slash', keyCode: 191, text: '/' },
	' ': { code: 'Space', keyCode: 32, text: ' ' },
};

/** What Shift types on a US keyboard for the keys that have two characters. */
const SHIFTED: Record<string, string> = {
	'1': '!',
	'2': '@',
	'3': '#',
	'4': '$',
	'5': '%',
	'6': '^',
	'7': '&',
	'8': '*',
	'9': '(',
	'0': ')',
	'[': '{',
	']': '}',
	'/': '?',
};

/**
 * Turns a key such as `Ctrl+Shift+K`, `ArrowUp` or `a` into the values the browser's input
 * protocol needs. The key after the last `+` is the key itself; the ones before it are modifiers.
 */
export function parseKey(spec: string): KeyPress {
	const parts = spec.endsWith('+')
		? [...spec.slice(0, -1).split('+').filter(Boolean), '+']
		: spec.split('+');
	const name = parts.pop() ?? '';
	let modifiers = 0;
	for (const part of parts) {
		const bit = MODIFIER_BITS[part.toLowerCase() as keyof typeof MODIFIER_BITS];
		if (bit === undefined) throw new Error(`Unknown modifier "${part}" in "${spec}".`);
		modifiers |= bit;
	}
	const shortcut =
		(modifiers & (MODIFIER_BITS.alt | MODIFIER_BITS.ctrl | MODIFIER_BITS.meta)) !== 0;
	const named = NAMED[name];
	if (named) {
		const shifted = modifiers & MODIFIER_BITS.shift ? SHIFTED[name] : undefined;
		return {
			key: shifted ?? name,
			code: named.code,
			keyCode: named.keyCode,
			text: shortcut ? null : (shifted ?? named.text),
			modifiers,
		};
	}
	if (name.length === 1 && /[a-z]/i.test(name)) {
		const lower = name.toLowerCase();
		const shown = modifiers & MODIFIER_BITS.shift ? lower.toUpperCase() : lower;
		return {
			key: shown,
			code: `Key${lower.toUpperCase()}`,
			keyCode: lower.toUpperCase().charCodeAt(0),
			text: shortcut ? null : shown,
			modifiers,
		};
	}
	if (name.length === 1 && /[0-9]/.test(name)) {
		const shown = modifiers & MODIFIER_BITS.shift ? (SHIFTED[name] ?? name) : name;
		return {
			key: shown,
			code: `Digit${name}`,
			keyCode: name.charCodeAt(0),
			text: shortcut ? null : shown,
			modifiers,
		};
	}
	throw new Error(`No key "${name}" in "${spec}".`);
}
