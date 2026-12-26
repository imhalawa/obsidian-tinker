/** Stand-in for the types-only `obsidian` package. Add a stub only when a test needs it. */
export class Plugin {}
export class Notice {
	constructor(public message: string) {}
}
/** Keeps what the reading view needs: a child whose `onunload` the test calls. */
export class MarkdownRenderChild {
	constructor(public containerEl: HTMLElement) {}
	onunload(): void {}
}
