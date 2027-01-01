// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { colorsBehind } from "../colors-behind"

afterEach(() => document.body.replaceChildren())

it("finds what shows through a picture, out of a shadow tree and past a gradient", () => {
  document.body.innerHTML = `<main style="background-color: rgb(255, 0, 0)">
    <article style="background-color: rgb(13, 17, 23)">
      <section style="background-color: rgba(255, 255, 255, 0.1)"></section>
    </article></main>`
  const image = document.createElement("img")
  const card = document.createElement("div")
  card.style.backgroundImage = "linear-gradient(red, blue)"
  card.append(image)
  document.querySelector("section")!.attachShadow({ mode: "open" }).append(card)
  expect(colorsBehind(image)).toEqual(["rgba(255, 255, 255, 0.1)", "rgb(13, 17, 23)"])

  image.style.backgroundColor = "rgb(255, 255, 255)"
  expect(colorsBehind(image)).toEqual(["rgb(255, 255, 255)"])
})
