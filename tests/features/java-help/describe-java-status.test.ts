import { describe, expect, it } from 'vitest';
import { describeJavaStatus } from '../../../src/features/java-help';

const missing = 'Java was not found. Install a JDK, version 25 or newer, then restart Obsidian.';
const hint = 'winget install EclipseAdoptium.Temurin.25.JDK';

describe('describeJavaStatus', () => {
	it('says nothing when Java is fine', () => {
		expect(
			describeJavaStatus({ status: 'ok', path: '/bin/java', major: 25 }, 'linux'),
		).toBeNull();
	});

	it('says Java is missing', () => {
		expect(describeJavaStatus({ status: 'missing' }, 'linux')).toBe(missing);
	});

	it('names the version found when it is too old', () => {
		expect(describeJavaStatus({ status: 'tooOld', major: 21 }, 'darwin')).toBe(
			'Tinker needs Java 25 or newer. This computer has Java 21.',
		);
	});

	it('says there is no compiler', () => {
		expect(describeJavaStatus({ status: 'noCompiler' }, 'linux')).toBe(
			'This Java can run programs but has no compiler. Install a full JDK, version 25 or newer.',
		);
	});

	it('adds the winget line on Windows', () => {
		expect(describeJavaStatus({ status: 'missing' }, 'win32')).toBe(`${missing}\n${hint}`);
	});
});
