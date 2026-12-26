export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A response to a request: version 2.0, no method, and exactly one of result or error. */
export function isResponse(message: unknown): message is JsonObject {
	return (
		isObject(message) &&
		message.jsonrpc === '2.0' &&
		!('method' in message) &&
		'result' in message !== 'error' in message
	);
}
