import { isObject } from './json-rpc';

/** The one signature to show. */
export interface SignatureHelp {
	label: string;
	/** Where the parameter being written stands in the label, or null. */
	parameter: [number, number] | null;
	documentation: string;
	/** Which of `count` signatures this is, counted from 1. */
	number: number;
	count: number;
}

function indexOf(value: unknown): number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** LSP gives a parameter as offsets in the label, or as the text it is there. */
function parameterRange(label: string, parameter: unknown): [number, number] | null {
	const written: unknown = isObject(parameter) ? parameter.label : undefined;
	if (typeof written === 'string') {
		const from = label.indexOf(written);
		return from < 0 || !written ? null : [from, from + written.length];
	}
	if (!Array.isArray(written)) return null;
	const range: unknown[] = written;
	const [from, to] = range;
	if (typeof from !== 'number' || typeof to !== 'number') return null;
	return from >= 0 && from < to && to <= label.length ? [from, to] : null;
}

/** Reads the result of `textDocument/signatureHelp`, or null when there is none. */
export function parseSignatureHelp(result: unknown): SignatureHelp | null {
	if (!isObject(result) || !Array.isArray(result.signatures)) return null;
	const signatures: unknown[] = result.signatures;
	const active = Math.min(indexOf(result.activeSignature), signatures.length - 1);
	const signature = signatures[active];
	if (!isObject(signature) || typeof signature.label !== 'string') return null;
	const { label, documentation } = signature;
	const parameters: unknown[] = Array.isArray(signature.parameters) ? signature.parameters : [];
	const parameter = indexOf(signature.activeParameter ?? result.activeParameter);
	const text = isObject(documentation) ? documentation.value : documentation;
	return {
		label,
		parameter: parameterRange(label, parameters[parameter]),
		documentation: typeof text === 'string' ? text : '',
		number: active + 1,
		count: signatures.length,
	};
}
