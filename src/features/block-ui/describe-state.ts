import type { BlockState } from '../block-session';

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)} s`;

function describeBare(state: BlockState): string {
	switch (state.kind) {
		case 'idle':
			// Nothing has happened yet, so there is nothing to say.
			return '';
		case 'waiting':
			return 'Waiting for the block before it';
		case 'running': {
			const text = state.startingSession
				? 'Starting Java…'
				: state.waitingForInput
					? 'Waiting for input'
					: 'Running';
			return state.interruptIgnored
				? `${text} · It did not stop. Press Stop to end the session.`
				: text;
		}
		case 'finished':
			// The tick says it worked. Only the time is left to tell, and the run count of a session.
			return state.runNumber === undefined
				? seconds(state.durationMs)
				: `Finished [${state.runNumber}] · ${seconds(state.durationMs)}`;
		case 'failed':
			if (state.runNumber !== undefined)
				return `Failed [${state.runNumber}] · ${seconds(state.durationMs)}`;
			return state.exitCode === null
				? `Crashed (${state.signal}) · ${seconds(state.durationMs)}`
				: `Failed · exit ${state.exitCode} · ${seconds(state.durationMs)}`;
		case 'stopped':
			if (state.variablesLost) return 'Session ended. Variables are lost.';
			return `Stopped · ${seconds(state.durationMs)}`;
		case 'failed-to-start':
			if (state.reason === 'requirements') return state.message;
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
