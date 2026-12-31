# Idea: Chloe watches a tab (screen share)

2026-12-31 · Ronnie · written with Claude Code (Claude Opus 5.5)

Status: built 2026-12-31 as the Tab journey (src/tabwatch.js). The share picker itself is untested by machine (headless Chrome cannot share); the watching was tested with a stand-in stream.

## What

Chloe scores any web page, video or game live, without that page being changed. She asks to share a tab
(the browser's own screen-share prompt, `getDisplayMedia`), the listener picks one, and she watches it
the way the Video journey watches a file: light and motion set the brightness, sudden big changes (cuts)
get a hit.

## Why this route

A page inside a frame can't see the page around it, and a page can't see other tabs: browsers forbid
it, for good reason. Today a host page has to watch itself and send Chloe messages (the embed, README
"Embedding Chloe"; Russell's cube does it). Screen share is the one way to watch something that has
not been changed, and the listener grants it each time.

## How it would work

- A "watch a tab" journey (or a switch on Video): a button calls `getDisplayMedia({ video: true })`;
  the shared tab plays into a hidden `<video>`.
- Four times a second, draw it into a 64 × 36 canvas; light = mean brightness, motion = mean change from the
  last frame. Normalise each against its own recent range (it drifts back over a few minutes), mix 70%
  light / 30% motion, as the Video journey and the cube watcher do.
- A cut = motion several times its recent average (and above a floor), at most one every 2 s: `cutHit`.
- The brightness target goes through the same path as the embed's `bright` message.
- Stopping the share (the browser's own "stop sharing" bar) ends the journey.

## Controls (sensitivity)

Who sets them (Ronnie, 2026-12-31: "I'm not sure normal users need to be playing with the sound"): visitors
to a page that embeds Chloe get only Sound on / off. The builder sets sensitivity once, in the host page's
config (for example `chloe: { range: 0.5, hits: "few" }`), tuned to that page's pictures. Only in tab
watching, where the listener picks an unknown tab, do these controls appear, in Chloe's own panel.

- **Range:** how far the picture can move the music, from a gentle lean around the centre to the whole
  ladder. The cube watcher uses the seven modes' full range.
- **Hits:** how big a change counts as a cut (off, few, many).
- **Follows:** the Video journey's light / motion mix, and its invert.
- **Pace:** how quickly the music follows (a smoothing time, like BERM's), so a flickering page doesn't
  churn scales.

## Notes

- Privacy: nothing leaves the browser; only a 64 × 36 sample is ever read. The share prompt and the
  browser's sharing bar make it plain that a tab is being watched.
- Chrome and Edge can share a single tab with its audio; Firefox shares windows and screens; Safari is
  limited. Phones mostly can't.
- A shared tab keeps running in the background, so its own animation keeps going.
- Light and flashing: a strobing page could make Chloe hit on every flash. The cut limit (one per 2 s)
  covers the sound side; the page itself is the viewer's choice (see nerve/docs/SAFETY_AND_MISUSE.md).
