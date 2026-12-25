export interface DisableComment {
	line: number;
	text: string;
}

const directive = /(\/\/|\/\*)\s*(eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck)/;

/** Finds comments that switch a lint or type check off. CI fails when any exist. */
export function findDisableComments(source: string): DisableComment[] {
	return source.split('\n').flatMap((lineText, index) => {
		const match = directive.exec(lineText);
		if (!match) return [];
		return [{ line: index + 1, text: lineText.slice(match.index).trim() }];
	});
}
