---
paths:
    - '**/*.ts'
    - '**/tsconfig*.json'
---

# TypeScript

- Keep strict mode. Fix the type instead of using `any`, `!` or a cast.
- Use `unknown` for outside data (settings, process output, language server messages) and narrow it with a guard before use.
- Use `import type` for types.
- Check object literals with `satisfies`.
- Let TypeScript infer local types. Write types on exported functions.
- List global type packages in `types`.
- Avoid `baseUrl` and `moduleResolution: node`. Both are deprecated.
- Fix deprecations. Do not hide them.
- One exported thing per concept. No default exports.
