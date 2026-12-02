import type { Script } from '@eli5/core';

/**
 * The owner-approved "Why is the sky blue?" beat script (220 words, lints clean), embedded for the fake
 * writer. Identical to packages/core/test/fixtures/sky-blue-script.json (asserted by fake-llm.test.ts).
 */
export const SKY_BLUE_SCRIPT: Script = {
  "angle": "the sky and the sunset are the same trick",
  "summary": "Sunlight holds every color. Tiny bits of air bounce short blue waves around the sky far more than long red ones, so we see blue.",
  "analogy": {
    "everydayThing": "ripples on a pond",
    "explains": "light travels as waves; blue waves are short and quick, red waves are long and lazy"
  },
  "cast": [
    {
      "id": "sunbeam",
      "label": "Sunbeam",
      "look": "a thick white beam of light from the sun"
    },
    {
      "id": "airBit",
      "label": "Air bit",
      "look": "a tiny round speck, many of them floating"
    },
    {
      "id": "blueWave",
      "label": "Blue light",
      "look": "short, tight, fast blue squiggle"
    },
    {
      "id": "redWave",
      "label": "Red light",
      "look": "long, slow, wide red squiggle"
    },
    {
      "id": "viewer",
      "label": "You",
      "look": "simple flat silhouette of a person looking up"
    }
  ],
  "beats": [
    {
      "id": "b1",
      "role": "hook",
      "narration": "Why is the sky blue? Not green. Not pink. Blue.",
      "visual": {
        "scene": "title_card",
        "description": "Huge question text over a flat sky. The sky flashes green, then pink, then snaps back to blue on each word.",
        "cast": [],
        "motion": "swap",
        "labels": [],
        "emphasis": "Blue"
      }
    },
    {
      "id": "b2",
      "role": "picture",
      "narration": "Sunlight looks white, but it's really every color mixed together. Red, orange, yellow, green, blue and purple, all packed into one beam.",
      "visual": {
        "scene": "process_flow",
        "description": "A white sunbeam enters from the top left, hits a raindrop and fans out into six colored stripes, each labeled as it is said.",
        "cast": [
          "sunbeam"
        ],
        "motion": "split",
        "labels": [
          "White light",
          "Every color"
        ],
        "emphasis": "every color"
      }
    },
    {
      "id": "b3",
      "role": "picture",
      "narration": "Now, the air around you isn't empty. It's full of tiny bits, way too small to see. One breath holds more of them than all the grains of sand on every beach on Earth.",
      "visual": {
        "scene": "scale_zoom",
        "description": "Zoom from a person's breath cloud down into a swarm of tiny dots. Split screen: one breath of dots on the left, a pile of beach sand on the right, a 'greater than' sign pops in.",
        "cast": [
          "airBit",
          "viewer"
        ],
        "motion": "zoom_in",
        "labels": [
          "One breath",
          "All the sand"
        ],
        "emphasis": "One breath"
      }
    },
    {
      "id": "b4",
      "role": "question",
      "narration": "Sunlight flying through all those tiny bits gets bounced around. But here's the weird part. They don't bounce every color the same.",
      "visual": {
        "scene": "labeled_diagram",
        "description": "The sunbeam passes through a field of air bits. A few sparks of light fly off sideways. A big question mark appears over the colors.",
        "cast": [
          "sunbeam",
          "airBit"
        ],
        "motion": "bounce",
        "labels": [
          "Tiny air bits"
        ],
        "emphasis": "the same"
      }
    },
    {
      "id": "b5",
      "role": "reveal",
      "narration": "Light moves in waves, kind of like ripples on a pond. Red light makes long, lazy waves. Blue light makes short, quick ones. And tiny bits of air bounce the short blue waves about five times more than the long red ones.",
      "visual": {
        "scene": "comparison",
        "description": "Left: a long, slow red ripple. Right: a short, fast blue ripple. Both roll into a row of air bits. The blue one sprays off in all directions; the red one mostly rolls on. A '5x' counter ticks up on the blue side.",
        "cast": [
          "redWave",
          "blueWave",
          "airBit"
        ],
        "motion": "compare",
        "labels": [
          "Long red wave",
          "Short blue wave"
        ],
        "emphasis": "five times"
      }
    },
    {
      "id": "b6",
      "role": "wow",
      "narration": "So blue gets tossed all over the sky and comes at you from every direction. The whole sky glows blue! Purple bounces even more. But the sun makes less purple, and your eyes aren't great at seeing it.",
      "visual": {
        "scene": "labeled_diagram",
        "description": "Wide shot: a person under a dome of sky. Blue arrows arrive at their eyes from all over the dome. A small purple arrow appears, then fades as a 'less purple' label and a squinting eye icon pop in.",
        "cast": [
          "viewer",
          "blueWave"
        ],
        "motion": "converge",
        "labels": [
          "Less purple"
        ],
        "emphasis": "every direction"
      }
    },
    {
      "id": "b7",
      "role": "callback",
      "narration": "Now look at a sunset. The sun is low, so its light takes a much longer trip through the air. Along the way, most of the blue gets bounced away. What's left? Red and orange.",
      "visual": {
        "scene": "comparison",
        "description": "Side view of the curved Earth with a thin air layer. Noon path is short and straight down; sunset path is long and slanted. Along the long path, blue dots peel off one by one until only red and orange reach the person.",
        "cast": [
          "sunbeam",
          "viewer",
          "airBit"
        ],
        "motion": "travel",
        "labels": [
          "Noon path",
          "Sunset path"
        ],
        "emphasis": "longer trip"
      }
    },
    {
      "id": "b8",
      "role": "close",
      "narration": "Same air, same sunlight, just a longer trip. So next time someone looks up and asks you,",
      "visual": {
        "scene": "title_card",
        "description": "Day sky and sunset sky side by side, merging into one. The person looks up; the frame holds on the blue sky, ready to loop to the opening question.",
        "cast": [
          "viewer"
        ],
        "motion": "merge",
        "labels": [],
        "emphasis": "Same air"
      }
    }
  ]
};
