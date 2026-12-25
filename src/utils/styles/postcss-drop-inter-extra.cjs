/**
 * Drops the `extra` face that @fontsource-variable/inter has had since 6.0. It covers symbols that
 * Chinese and Japanese text uses, such as ①, ※ and ☆, and Inter draws them for Latin text: ① is
 * taller than its line, ※ half its size. Without it they stay on the CJK font, as `--rf-font-sans`
 * means them to.
 */
module.exports = () => ({
  postcssPlugin: "postcss-drop-inter-extra",
  AtRule: {
    "font-face"(rule) {
      rule.walkDecls("src", (decl) => {
        if (decl.value.includes("/inter-extra-")) rule.remove()
      })
    },
  },
})

module.exports.postcss = true
