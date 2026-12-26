import { describe, expect, it } from 'vitest';
import { describeJavaStatus } from '../../../src/features/java-help';

const change = 'Change the Java command in Tinker settings.';
const context = { command: 'java {file}', minimum: 25 };

describe('describeJavaStatus', () => {
	it('says nothing when Java is fine', () => {
		expect(
			describeJavaStatus({ status: 'ok', path: '/bin/java', major: 25 }, context),
		).toBeNull();
	});

	it('says Java is missing and names the command tried', () => {
		expect(describeJavaStatus({ status: 'missing', command: 'java {file}' }, context)).toBe(
			`Java was not found. Install a JDK, version 25 or newer, then restart Obsidian. Tried: java {file}. ${change}`,
		);
	});

	it('uses the minimum it is given', () => {
		expect(describeJavaStatus({ status: 'noCompiler' }, { ...context, minimum: 21 })).toBe(
			'This Java can run programs but has no compiler. Install a full JDK, version 21 or newer.',
		);
	});

	it('names the version found when it is too old', () => {
		expect(describeJavaStatus({ status: 'tooOld', major: 21 }, context)).toBe(
			`Tinker needs Java 25 or newer. This computer has Java 21. ${change}`,
		);
	});

	it('says there is no compiler', () => {
		expect(describeJavaStatus({ status: 'noCompiler' }, context)).toBe(
			'This Java can run programs but has no compiler. Install a full JDK, version 25 or newer.',
		);
	});

	it('says a script cannot be started', () => {
		const message =
			'Tinker cannot start C:\\j\\java.cmd because it is a script. Point the Java command at java.exe.';
		expect(
			describeJavaStatus(
				{ status: 'cannotStart', command: 'java', path: 'C:\\j\\java.cmd', message },
				context,
			),
		).toBe(`${message} ${change}`);
	});

	it('says Java could not be run, with the command', () => {
		expect(
			describeJavaStatus(
				{ status: 'unknown', command: 'java {file}', path: '/bin/java' },
				context,
			),
		).toBe(`Tinker could not run /bin/java to check Java. Command: java {file}. ${change}`);
	});
});
