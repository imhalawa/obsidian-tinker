---
paths:
    - '**/*.css'
    - 'src/**/*ui/**'
---

# Styles

- Prefix every class with `tinker-`. Style only elements the plugin created.
- Use Obsidian's documented CSS variables for color, font, spacing and radius, so themes keep working.
- No `!important`. No inline styles; set a class or a CSS variable on a plugin element.
- Check the light and dark themes. Never rely on color alone: add text or a label.
- Keep focus visible with `--background-modifier-border-focus`.
- Respect `prefers-reduced-motion`.
