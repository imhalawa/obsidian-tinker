/** Carries whole JSON messages as strings. Framing is the adapter's job. */
export interface Transport {
	send(message: string): void;
	onMessage(handler: (message: string) => void): void;
	onClose(handler: () => void): void;
	close(): void;
}
