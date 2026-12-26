import { execFile } from 'node:child_process';

const timeoutMilliseconds = 10_000;

/** Runs a program with an argument array and no shell. Resolves stdout then stderr as one text. */
export function nodeExec(program: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(
			program,
			args,
			{ windowsHide: true, timeout: timeoutMilliseconds, shell: false },
			(error, stdout, stderr) => {
				if (error) reject(new Error(error.message, { cause: error }));
				else resolve(`${stdout}\n${stderr}`);
			},
		);
	});
}
