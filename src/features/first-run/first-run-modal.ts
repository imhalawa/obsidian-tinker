import { Modal, Setting, type App } from 'obsidian';
import { firstRunLines, firstRunTitle } from './first-run-text';

/** Asks once. Resolves true when the user chooses to run. */
export function askFirstRun(app: App): Promise<boolean> {
	return new Promise((resolve) => {
		const modal = new Modal(app);
		let answered = false;
		const answer = (accepted: boolean) => {
			answered = true;
			resolve(accepted);
			modal.close();
		};
		modal.titleEl.setText(firstRunTitle);
		for (const line of firstRunLines) modal.contentEl.createEl('p', { text: line });
		new Setting(modal.contentEl)
			.addButton((button) =>
				button
					.setButtonText('Run anyway')
					.setCta()
					.onClick(() => answer(true)),
			)
			.addButton((button) => button.setButtonText('Cancel').onClick(() => answer(false)));
		modal.onClose = () => {
			if (!answered) resolve(false);
		};
		modal.open();
	});
}
