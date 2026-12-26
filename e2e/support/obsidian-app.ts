import { spawn, type ChildProcess } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DevtoolsConnection } from './devtools';
import { ensureObsidian } from './install-obsidian';

// Test code may use Obsidian internals (app.plugins, app.changeTheme) to drive the app.
// The plugin itself never does. This file is the only place they are allowed.
const DISPLAY = ':99';
const SCREEN_SIZE = '3840x2160x24';
const WINDOW_ORIGIN = process.platform === 'linux' ? 0 : -32000;
const PLUGIN_ID = 'tinker';
const PLUGIN_FILES = ['main.js', 'manifest.json', 'styles.css'];

function debugPort(userData: string): number {
	return Number(readFileSync(join(userData, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
}

export async function waitFor<T>(
	description: string,
	attempt: () => Promise<T | null>,
	tries = 120,
): Promise<T> {
	for (let count = 0; count < tries; count += 1) {
		const value = await attempt().catch(() => null);
		if (value !== null) return value;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`Timed out waiting for ${description}.`);
}

/** A running Obsidian window with the plugin enabled in a throwaway vault. */
export class ObsidianApp {
	private constructor(
		private readonly process: ChildProcess,
		private readonly display: ChildProcess | null,
		private readonly connection: DevtoolsConnection,
		private readonly workspace: string,
	) {}

	static async start(): Promise<ObsidianApp> {
		const app = await ObsidianApp.launch();
		try {
			await app.enablePlugin();
		} catch (error) {
			await app.stop();
			throw error;
		}
		return app;
	}

	private static async launch(): Promise<ObsidianApp> {
		const resources: {
			child?: ChildProcess;
			display?: ChildProcess | null;
			workspace?: string;
		} = {};
		try {
			return await ObsidianApp.launchInto(resources);
		} catch (error) {
			resources.child?.kill('SIGKILL');
			resources.display?.kill('SIGKILL');
			if (resources.workspace) removeWorkspace(resources.workspace);
			throw error;
		}
	}

	private static async launchInto(resources: {
		child?: ChildProcess;
		display?: ChildProcess | null;
		workspace?: string;
	}): Promise<ObsidianApp> {
		const workspace = mkdtempSync(join(tmpdir(), 'tinker-e2e-'));
		resources.workspace = workspace;
		const vault = join(workspace, 'vault');
		const pluginDirectory = join(vault, '.obsidian', 'plugins', PLUGIN_ID);
		mkdirSync(pluginDirectory, { recursive: true });
		for (const file of PLUGIN_FILES)
			cpSync(join(process.cwd(), file), join(pluginDirectory, file));
		const userData = join(workspace, 'user-data');
		mkdirSync(userData, { recursive: true });
		writeFileSync(
			join(userData, 'obsidian.json'),
			JSON.stringify({ vaults: { tinker: { path: vault, ts: 1, open: true } } }),
		);
		const display =
			process.platform === 'linux'
				? spawn('Xvfb', [DISPLAY, '-screen', '0', SCREEN_SIZE], { stdio: 'ignore' })
				: null;
		resources.display = display;
		if (display) {
			await waitFor('the virtual display', async () =>
				existsSync(`/tmp/.X11-unix/X${DISPLAY.slice(1)}`) && display.exitCode === null
					? true
					: null,
			);
		}
		const env = display ? { ...process.env, DISPLAY } : process.env;
		const child = spawn(
			ensureObsidian(),
			[
				'--no-sandbox',
				'--disable-gpu',
				'--disable-backgrounding-occluded-windows',
				'--disable-renderer-backgrounding',
				'--remote-debugging-port=0',
				`--user-data-dir=${userData}`,
			],
			{ env, stdio: 'ignore' },
		);
		resources.child = child;
		const connection = await waitFor('Obsidian to start', async () => {
			const opened = await DevtoolsConnection.connect(debugPort(userData));
			const ready = await opened.evaluate<boolean>(
				'typeof app !== "undefined" && app.workspace.layoutReady === true',
			);
			return ready ? opened : null;
		});
		const app = new ObsidianApp(child, display, connection, workspace);
		await app.dismissTrustPrompt();
		await app.evaluate(
			`(electronWindow.setBounds({ x: ${WINDOW_ORIGIN}, y: ${WINDOW_ORIGIN}, width: 1280, height: 900 }), true)`,
		);
		return app;
	}

	async enablePlugin(): Promise<void> {
		await this.evaluate(
			`(async () => { await app.plugins.setEnable(true); await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)}); })()`,
		);
	}

	async disablePlugin(): Promise<void> {
		await this.evaluate(
			`(async () => { await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)}); })()`,
		);
	}

	consoleErrors(): string[] {
		return this.connection.consoleErrors();
	}

	/** Presses a real key in the window. */
	async press(key: 'Tab' | 'Enter'): Promise<void> {
		if (key === 'Tab') await this.connection.key('Tab', 'Tab', 9, null, 0);
		else await this.connection.key('Enter', 'Enter', 13, '\r', 0);
	}

	evaluate<T>(expression: string): Promise<T> {
		return this.connection.evaluate<T>(expression);
	}

	/** Presses and releases a real key, so Obsidian's own key handling sees it as the user's. */
	key(
		key: string,
		code: string,
		keyCode: number,
		text: string | null,
		modifiers: number,
	): Promise<void> {
		return this.connection.key(key, code, keyCode, text, modifiers);
	}

	/** Types text into the focused element one character at a time, the way input methods do. */
	insertText(text: string): Promise<void> {
		return this.connection.insertText(text);
	}

	/** Moves the pointer to a point of the window. */
	hover(x: number, y: number): Promise<void> {
		return this.connection.pointer(x, y, 'move', 'left', 0);
	}

	/** Switches between the light and dark theme. */
	async setTheme(theme: 'light' | 'dark'): Promise<void> {
		await this.evaluate(
			`(app.changeTheme(${JSON.stringify(theme === 'dark' ? 'obsidian' : 'moonstone')}), true)`,
		);
	}

	/**
	 * Prints the window to a PDF file with Electron's own print engine. The DevTools protocol of
	 * the window has no print command, so this asks the window's web contents through Electron.
	 */
	async printToPdf(path: string): Promise<void> {
		const data = await this.evaluate<string>(
			`(async () => {
				const electron = require("electron");
				const contents = electron.remote.getCurrentWebContents();
				const pdf = await contents.printToPDF({ printBackground: true });
				return Buffer.from(pdf).toString("base64");
			})()`,
		);
		writeFileSync(path, Buffer.from(data, 'base64'));
	}

	async screenshot(path: string): Promise<void> {
		writeFileSync(path, Buffer.from(await this.connection.screenshot(), 'base64'));
	}

	private async dismissTrustPrompt(): Promise<void> {
		await this.evaluate(
			`new Promise((resolve) => { let tries = 0; const check = () => { if (activeDocument.querySelector(".modal-container")) { activeDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); resolve(true); } else if (tries > 40) resolve(false); else { tries += 1; setTimeout(check, 100); } }; check(); })`,
		);
	}

	async stop(): Promise<void> {
		// Disable the plugin first so it stops the programs it started; a killed Obsidian cannot.
		await Promise.race([
			this.disablePlugin().catch(() => undefined),
			new Promise((resolve) => setTimeout(resolve, 10_000)),
		]);
		this.connection.close();
		const alreadyExited = this.process.exitCode !== null || this.process.signalCode !== null;
		const exited = alreadyExited
			? Promise.resolve()
			: new Promise((resolve) => this.process.once('exit', resolve));
		this.process.kill('SIGKILL');
		this.display?.kill('SIGKILL');
		await exited;
		removeWorkspace(this.workspace);
	}
}

/**
 * Electron's helper processes can still write for a moment after the main process is gone.
 * A temporary folder left behind is no reason to fail a test run or hide the real error.
 */
function removeWorkspace(path: string): void {
	try {
		rmSync(path, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
	} catch {
		// Left for the system to clean up.
	}
}
