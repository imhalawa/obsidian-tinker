import { createHash } from 'node:crypto';

/** A short fingerprint of a block's code, ignoring line ending style. */
export function hashCode(code: string): string {
	return createHash('sha256').update(code.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
}
