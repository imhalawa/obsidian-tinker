const keyAtEnd = /\(TNKR-\d+\)$/;

/** A commit subject ends with its Jira key, such as `(TNKR-6)`. */
export const subjectEndsWithKey = ({ header }) => [
	keyAtEnd.test(header ?? ''),
	'The subject must end with the Jira key, such as: fix(blocks): find fenced blocks (TNKR-6)',
];

export default {
	extends: ['@commitlint/config-conventional'],
	plugins: [{ rules: { 'subject-ends-with-key': subjectEndsWithKey } }],
	rules: { 'subject-ends-with-key': [2, 'always'] },
};
