import { describe, expect, it } from 'vitest';
import { checkConfiguredJava } from '../../../src/features/java-help';
import { findJava25 } from '../../support/find-java';

describe('checkConfiguredJava', () => {
	it('finds the Java named in the run command', async () => {
		const java = await findJava25();
		expect(await checkConfiguredJava(`"${java}" {file}`)).toMatchObject({
			status: 'ok',
			path: java,
		});
	}, 60_000);

	it('says when the program of the command is not there', async () => {
		expect(await checkConfiguredJava('tinker-no-such-java {file}')).toEqual({
			status: 'missing',
			command: 'tinker-no-such-java {file}',
		});
	});
});
