// The build (esbuild `text` loader) and the tests (a small Vite plugin) both turn these files into a string.
declare module '*.py' {
	const text: string;
	export default text;
}

declare module '*.java' {
	const text: string;
	export default text;
}
