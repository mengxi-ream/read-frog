---
"@read-frog/extension": patch
---

fix(deps): move to `@read-frog/layout-engine` 0.10.0, the version `@read-frog/definitions` already uses, so the extension bundles one copy of it. In a custom action's layout, CSS too complex to apply safely now turns off all of the layout's `<style>` CSS, and the layout editor says which limit it goes over. Several `data-speak-autoplay` elements now read one after another, instead of only the first. The layout editor no longer suggests the filters that do nothing in a custom action (`media`, `strip_media_refs`, `type_answer` and `type_compare`).
