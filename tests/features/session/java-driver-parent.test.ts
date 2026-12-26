import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { isAlive } from '../../support/is-alive';
import { javaCommand, javaDriverPath } from '../../support/java-driver';

const pids: number[] = [];
afterEach(() => {
	for (const pid of pids.splice(0)) {
		if (isAlive(pid)) process.kill(pid, 'SIGKILL');
	}
});

async function waitUntil(done: () => boolean, milliseconds: number): Promise<void> {
	const deadline = Date.now() + milliseconds;
	while (!done()) {
		if (Date.now() > deadline) throw new Error('timed out');
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

// A shell starts the driver and stays its parent. A sleeping process holds the write end of the
// driver's input, so the pipe never closes. The shell's end is the crash of Tinker, and only the
// end of the parent tells the driver to leave.
describe.skipIf(process.platform === 'win32')('Java driver: when its parent process ends', () => {
	it('ends itself and the Java process of the session', async () => {
		const script = `sh -c 'echo "$$" >&2; exec sleep 120' | ${javaCommand} "$1" & echo "$!"; wait`;
		const shell = spawn('sh', ['-c', script, 'sh', javaDriverPath], {
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		let output = '';
		let sleeperText = '';
		shell.stdout.setEncoding('utf8');
		shell.stdout.on('data', (chunk: string) => {
			output += chunk;
		});
		shell.stderr.setEncoding('utf8');
		shell.stderr.on('data', (chunk: string) => {
			sleeperText += chunk;
		});
		await waitUntil(() => output.includes('"ready"') && sleeperText.includes('\n'), 20000);
		pids.push(Number(sleeperText.split('\n')[0]));
		const driverPid = Number(output.split('\n')[0]);
		pids.push(driverPid);
		expect(isAlive(driverPid)).toBe(true);
		shell.kill('SIGKILL');
		await waitUntil(() => !isAlive(driverPid), 5000);
		expect(isAlive(driverPid)).toBe(false);
	}, 40000);
});
