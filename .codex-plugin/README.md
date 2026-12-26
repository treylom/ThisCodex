# Codex plugin packaging — adds the skills, does not set up the bot

This directory exists so ThisCodex follows the OpenAI plugin packaging
conventions (`openai/plugins` / `obra/superpowers` sync pattern).

On codex-cli 0.174.0 the plugin installs and its skills are listed (checked
2026-12-27 with a throwaway `CODEX_HOME`). The plugin alone is not a finished
bot setup, so run guided onboarding after installing:

```bash
codex plugin marketplace add treylom/tofukyung-plugins
codex plugin add thiscodex@tofukyung-plugins
npx github:treylom/ThisCodex init     # bot setup (needed)
```

Skill placement (`skills/thiscodex/` → your Codex skills directory) also works.
Not checked: whether the bundled hooks run after a plugin install. See
`README.md` §Help & Getting Started and `skills/thiscodex/SKILL.md`.
