import { existsSync, statSync } from 'node:fs';
import {
	type App,
	Notice,
	type Plugin,
	PluginSettingTab,
	type SettingDefinitionItem,
} from 'obsidian';
import { findOnPath, splitCommand, type LanguageEntry } from '../language-map';
import { readSettingValue, writeSettingValue } from './setting-keys';
import { validateField, type EditableField } from './validate-field';
import type { TinkerSettings } from './tinker-settings';

export interface SettingsTabHost extends Plugin {
	settings: TinkerSettings;
	saveSettings(): Promise<void>;
}

function checkProgram(command: string): string {
	let program = '';
	try {
		program = splitCommand(command)[0] ?? '';
	} catch {
		return 'The command has an unclosed quote.';
	}
	if (program === '') return 'The command is empty.';
	const found = findOnPath(program, {
		pathVariable: process.env['PATH'] ?? '',
		pathExtensions: process.env['PATHEXT'],
		platform: process.platform,
		isFile: (path) => existsSync(path) && statSync(path).isFile(),
	});
	return found
		? `Found ${found}`
		: `"${program}" was not found on your PATH. Change the command in Settings, Tinker.`;
}

/** The language map: one page per language. Adding a language is adding a page. */
export class TinkerSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly host: SettingsTabHost,
	) {
		super(app, host);
	}

	override getControlValue(key: string): unknown {
		return readSettingValue(this.host.settings, key);
	}

	override async setControlValue(key: string, value: unknown): Promise<void> {
		writeSettingValue(this.host.settings, key, value);
		try {
			await this.host.saveSettings();
		} catch {
			new Notice('Tinker could not save its settings.');
		}
	}

	private async saveAndRefresh(): Promise<void> {
		try {
			await this.host.saveSettings();
		} catch {
			new Notice('Tinker could not save its settings.');
		}
		this.update();
	}

	override getSettingDefinitions(): SettingDefinitionItem[] {
		const { languages } = this.host.settings;
		return [
			{
				type: 'list',
				heading: 'Languages',
				emptyState: 'No languages yet. Add one with the plus button.',
				addItem: {
					name: 'Add language',
					action: () => {
						languages.push({ key: '', command: '', extension: '' });
						void this.saveAndRefresh();
					},
				},
				onDelete: (index) => {
					languages.splice(index, 1);
					void this.saveAndRefresh();
				},
				items: languages.map((entry, position) => this.languagePage(entry, position)),
			},
			{
				type: 'group',
				heading: 'Code blocks',
				items: [
					{
						name: 'Line numbers',
						desc: 'Number the lines of blocks you can run. Copied code has no numbers.',
						control: { type: 'toggle', key: 'showLineNumbers', defaultValue: true },
					},
					{
						name: 'Wrap long lines',
						desc: 'In the code of blocks you can run while editing, and in their output. Off scrolls sideways.',
						control: { type: 'toggle', key: 'wrapLines', defaultValue: true },
					},
				],
			},
			{
				type: 'group',
				heading: 'Java',
				items: [
					{
						name: 'Share definitions between Java blocks',
						desc: 'Java blocks of one note run in one session. A variable, method or class from one block works in the next. Off runs each block on its own. A block that starts with a package line always runs on its own.',
						control: {
							type: 'toggle',
							key: 'shareJavaDefinitions',
							defaultValue: true,
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Keys',
				items: [
					{
						name: 'Shift+Enter runs the block',
						desc: 'Inside a block you can run, Shift+Enter runs it and moves to the next block, as in Jupyter. Outside a block it keeps its normal meaning.',
						control: { type: 'toggle', key: 'shiftEnterRuns', defaultValue: true },
					},
				],
			},
			{
				type: 'group',
				heading: 'Output',
				items: [
					{
						name: 'Lines kept per block',
						desc: 'Older lines are dropped while a program runs.',
						control: {
							type: 'number',
							key: 'maxOutputLines',
							min: 1,
							defaultValue: 5000,
						},
					},
					{
						name: 'Terminal height in lines',
						control: { type: 'number', key: 'terminalLines', min: 1, defaultValue: 16 },
					},
				],
			},
		];
	}

	private languagePage(entry: LanguageEntry, position: number) {
		const otherNames = () =>
			this.host.settings.languages
				.filter((_, other) => other !== position)
				.map((item) => item.key);
		const field = (name: string, desc: string, key: EditableField) => ({
			name,
			desc,
			control: {
				type: 'text' as const,
				key: `languages.${position}.${key}`,
				validate: (value: string) => validateField(key, value, otherNames()),
			},
		});
		return {
			type: 'page' as const,
			name: entry.key === '' ? 'New language' : entry.key,
			desc: 'Press to edit.',
			displayValue: () => entry.command,
			items: [
				field('Name', 'The word after the three backticks, like java.', 'key'),
				field(
					'Run command',
					'For example: java {file}. {file} is the file Tinker writes.',
					'command',
				),
				field('File extension', 'Without a dot, like java.', 'extension'),
				field(
					'Language server command',
					'Optional. Used for completion and errors.',
					'serverCommand',
				),
				{
					name: 'Check command',
					desc: 'Looks for the program on your PATH without running it.',
					action: () => new Notice(checkProgram(entry.command)),
				},
			],
		};
	}
}
