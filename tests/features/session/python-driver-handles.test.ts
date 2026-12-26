import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { driverPath, pythonCommand } from '../../support/python-driver';

const folders: string[] = [];
afterEach(() => {
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

// Runs a script in a fresh Python that has the driver loaded as a module, as `driver`.
function runWithDriver(script: string): { status: number | null; stdout: string; stderr: string } {
	const folder = mkdtempSync(join(tmpdir(), 'tinker-handles-'));
	folders.push(folder);
	const loader =
		'import importlib.util, json, sys\n' +
		`spec = importlib.util.spec_from_file_location("tinker_driver", ${JSON.stringify(driverPath)})\n` +
		'driver = importlib.util.module_from_spec(spec)\n' +
		'spec.loader.exec_module(driver)\n';
	const result = spawnSync(pythonCommand(), ['-c', loader + script, folder], {
		encoding: 'utf8',
		// Loading the driver as a module must not leave a compiled copy next to it.
		env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
		windowsHide: true,
	});
	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('Python driver: Win32 standard handles', () => {
	it('points the standard handles at the new descriptors when it redirects them', () => {
		const result = runWithDriver(
			'calls = []\n' +
				'driver.set_windows_standard_handle = lambda kind, fd: calls.append([kind, fd])\n' +
				'driver.FdCapture().start()\n' +
				'open(sys.argv[1] + "/calls.json", "w").write(json.dumps(calls))\n',
		);
		expect(result.stderr).toBe('');
		expect(result.status).toBe(0);
		const folder = folders[0] ?? '';
		expect(JSON.parse(readFileSync(join(folder, 'calls.json'), 'utf8'))).toEqual([
			['input', 0],
			['output', 1],
			['error', 2],
		]);
	});

	it('ignores any failure of the Win32 calls', () => {
		// On Linux and macOS there is no kernel32 or msvcrt, so every call fails.
		const result = runWithDriver(
			'sys.platform = "win32"\n' +
				'driver.set_windows_standard_handle("input", 0)\n' +
				'driver.set_windows_standard_handle("output", 1)\n' +
				'driver.set_windows_standard_handle("error", 99999)\n' +
				'print("survived")\n',
		);
		expect(result.stderr).toBe('');
		expect(result.status).toBe(0);
		expect(result.stdout.trim()).toBe('survived');
	});
});
