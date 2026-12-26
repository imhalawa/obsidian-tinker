import type { Position, Range } from '../types';
import { isObject } from './json-rpc';

export interface Diagnostic {
	range: Range;
	message: string;
}

export interface PublishedDiagnostics {
	uri: string;
	/** The document version the server checked, when it says. */
	version: number | undefined;
	diagnostics: Diagnostic[];
}

const isCount = (value: unknown): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= 0;

function positionOf(value: unknown): Position | null {
	if (!isObject(value) || !isCount(value.line) || !isCount(value.character)) return null;
	return { line: value.line, character: value.character };
}

export function rangeOf(value: unknown): Range | null {
	if (!isObject(value)) return null;
	const start = positionOf(value.start);
	const end = positionOf(value.end);
	return start && end ? { start, end } : null;
}

function diagnosticOf(value: unknown): Diagnostic[] {
	if (!isObject(value) || typeof value.message !== 'string') return [];
	const range = rangeOf(value.range);
	return range ? [{ range, message: value.message }] : [];
}

/** Reads the params of `textDocument/publishDiagnostics`, or null when they are not that. */
export function parsePublishedDiagnostics(params: unknown): PublishedDiagnostics | null {
	if (!isObject(params) || typeof params.uri !== 'string') return null;
	if (!Array.isArray(params.diagnostics)) return null;
	return {
		uri: params.uri,
		version: typeof params.version === 'number' ? params.version : undefined,
		diagnostics: params.diagnostics.flatMap(diagnosticOf),
	};
}
