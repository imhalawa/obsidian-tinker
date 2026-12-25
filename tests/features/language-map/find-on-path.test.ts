import { describe, expect, it } from 'vitest';
import { findOnPath } from '../../../src/features/language-map';

const exists = (files: string[]) => (path: string) => files.includes(path);

describe('findOnPath', () => {
	it('finds a program in the first folder that has it', () => {
		const found = findOnPath('java', {
			pathVariable: '/a:/b:/c',
			platform: 'linux',
			isFile: exists(['/b/java', '/c/java']),
		});
		expect(found).toBe('/b/java');
	});

	it('returns null when no folder has it', () => {
		expect(
			findOnPath('java', { pathVariable: '/a:/b', platform: 'linux', isFile: exists([]) }),
		).toBeNull();
	});

	it('checks a program given with a folder as it is', () => {
		expect(
			findOnPath('/opt/jdk/bin/java', {
				pathVariable: '/a',
				platform: 'linux',
				isFile: exists(['/opt/jdk/bin/java']),
			}),
		).toBe('/opt/jdk/bin/java');
		expect(
			findOnPath('/opt/jdk/bin/java', {
				pathVariable: '/a',
				platform: 'linux',
				isFile: exists([]),
			}),
		).toBeNull();
	});

	it('tries the Windows extensions and uses semicolons', () => {
		const found = findOnPath('java', {
			pathVariable: 'C:\\a;C:\\jdk\\bin',
			platform: 'win32',
			pathExtensions: '.COM;.EXE;.BAT',
			isFile: exists(['C:\\jdk\\bin\\java.EXE']),
		});
		expect(found).toBe('C:\\jdk\\bin\\java.EXE');
	});

	it('ignores empty entries in the path', () => {
		expect(
			findOnPath('x', { pathVariable: ':/a::', platform: 'linux', isFile: exists(['/a/x']) }),
		).toBe('/a/x');
	});

	it('returns null for an empty program name', () => {
		expect(
			findOnPath('', { pathVariable: '/a', platform: 'linux', isFile: () => true }),
		).toBeNull();
	});

	it('on Windows finds npm.cmd and not the extensionless script', () => {
		expect(
			findOnPath('npm', {
				pathVariable: 'C:\\n',
				platform: 'win32',
				pathExtensions: '.EXE;.CMD',
				isFile: exists(['C:\\n\\npm', 'C:\\n\\npm.CMD']),
			}),
		).toBe('C:\\n\\npm.CMD');
	});

	it('on Windows accepts a name that already has an extension', () => {
		expect(
			findOnPath('tool.exe', {
				pathVariable: 'C:\\n',
				platform: 'win32',
				pathExtensions: '.EXE;.CMD',
				isFile: exists(['C:\\n\\tool.exe']),
			}),
		).toBe('C:\\n\\tool.exe');
	});
});
