import type { BlockState } from '../block-session';

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)} s`;

function describeBare(state: BlockState): string {
	switch (state.kind) {
		case 'idle':
			return 'Ready';
		case 'running':
			return state.waitingForInput ? 'Running, waiting for input?' : 'Running';
		case 'finished':
			return `Finished, exit ${state.exitCode}, ${seconds(state.durationMs)}`;
		case 'failed':
			return state.exitCode === null
				? `Crashed, signal ${state.signal}, ${seconds(state.durationMs)}`
				: `Failed, exit ${state.exitCode}, ${seconds(state.durationMs)}`;
		case 'stopped':
			return `Stopped by you, ${seconds(state.durationMs)}`;
		case 'failed-to-start':
			if (state.reason === 'command-not-found')
				return `"${state.program}" was not found. Check the command in Settings, Tinker.`;
			if (state.reason === 'invalid-command')
				return `${state.message}. Fix it in Settings, Tinker.`;
			return `Could not start "${state.program}": ${state.message}`;
	}
}

/** The words shown next to the buttons. Also the text a screen reader announces. */
export function describeState(state: BlockState, outputIsFromOlderCode: boolean): string {
	const text = describeBare(state);
	return outputIsFromOlderCode ? `Output is from older code. ${text}` : text;
}
