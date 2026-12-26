export type IconName = 'play' | 'stop' | 'clear' | 'check' | 'x' | 'copy' | 'restart';

const svgNamespace = 'http://www.w3.org/2000/svg';

/** Line drawings in the style of Obsidian's own icons (24 by 24 grid, 2 wide stroke). */
const shapes: Record<IconName, string[]> = {
	play: ['M6 4l14 8-14 8z'],
	stop: ['M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z'],
	clear: [
		'm7 21-4.3-4.3a1 1 0 0 1 0-1.4l9.6-9.6a1 1 0 0 1 1.4 0l5.6 5.6a1 1 0 0 1 0 1.4L13 21',
		'M22 21H7',
		'm5 11 9 9',
	],
	check: ['M20 6 9 17l-5-5'],
	x: ['M18 6 6 18', 'M6 6l12 12'],
	restart: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
	copy: [
		'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z',
		'M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
	],
};

/** An icon as an SVG element. Colour follows the text colour of its parent. */
export function createIcon(document: Document, name: IconName): SVGElement {
	const svg = document.createElementNS(svgNamespace, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('class', `tinker-icon tinker-icon-${name}`);
	for (const data of shapes[name]) {
		const path = document.createElementNS(svgNamespace, 'path');
		path.setAttribute('d', data);
		svg.append(path);
	}
	return svg;
}
