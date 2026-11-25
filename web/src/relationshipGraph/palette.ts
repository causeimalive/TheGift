export type RgbTuple = [number, number, number]

export type ScenePalette = {
  clearColor: [number, number, number, number]
  fogColor: RgbTuple
  nodeColors: Record<string, RgbTuple>
  edgeColors: Record<string, RgbTuple>
}

export const SCENE_PALETTE: Record<'dark' | 'black' | 'light', ScenePalette> = {
  dark: {
    clearColor: [0.089, 0.107, 0.13, 1],
    fogColor: [0.089, 0.107, 0.13],
    nodeColors: {
      center: [232, 198, 126],
      verse: [241, 212, 146],
      person: [188, 172, 136],
      place: [170, 151, 110],
      theme: [220, 193, 134],
      originalWord: [199, 184, 126],
      topic: [210, 174, 108],
      doctrine: [232, 204, 150],
      related: [220, 191, 127],
      echo: [188, 172, 136],
      ambient: [170, 151, 110],
      userWaypoint: [199, 184, 126],
      friendWaypoint: [132, 210, 190],
      event: [188, 172, 136],
      book: [241, 212, 146],
      chapter: [199, 184, 126],
      strong: [220, 191, 127],
      medium: [195, 162, 101],
      soft: [167, 132, 74],
    },
    edgeColors: {
      crossReference: [232, 204, 150],
      theme: [210, 174, 108],
      bridge: [232, 204, 150],
      spoke: [158, 126, 74],
    },
  },
  // Pitch black — same star palette, but the WebGL clear and fog go to
  // true black so the scene matches the OLED ground around it.
  black: {
    clearColor: [0, 0, 0, 1],
    fogColor: [0, 0, 0],
    nodeColors: {
      center: [232, 198, 126],
      verse: [241, 212, 146],
      person: [188, 172, 136],
      place: [170, 151, 110],
      theme: [220, 193, 134],
      originalWord: [199, 184, 126],
      topic: [210, 174, 108],
      doctrine: [232, 204, 150],
      related: [220, 191, 127],
      echo: [188, 172, 136],
      ambient: [170, 151, 110],
      userWaypoint: [199, 184, 126],
      friendWaypoint: [132, 210, 190],
      event: [188, 172, 136],
      book: [241, 212, 146],
      chapter: [199, 184, 126],
      strong: [220, 191, 127],
      medium: [195, 162, 101],
      soft: [167, 132, 74],
    },
    edgeColors: {
      crossReference: [232, 204, 150],
      theme: [210, 174, 108],
      bridge: [232, 204, 150],
      spoke: [158, 126, 74],
    },
  },
  light: {
    // Warm parchment, a step deeper than --bg — the scene reads as aged
    // paper rather than white, and stars keep strong contrast.
    clearColor: [0.93, 0.894, 0.792, 1],
    fogColor: [0.93, 0.894, 0.792],
    nodeColors: {
      // Scripture stars print as dark ink-amber; satellite embers glow in
      // rust/ember orange so the two families read apart instantly.
      center: [190, 106, 22],
      verse: [122, 76, 26],
      book: [122, 76, 26],
      chapter: [132, 88, 38],
      person: [178, 76, 40],
      place: [148, 104, 40],
      theme: [188, 96, 28],
      event: [178, 76, 40],
      originalWord: [154, 94, 42],
      topic: [186, 98, 30],
      doctrine: [168, 88, 52],
      related: [190, 100, 32],
      echo: [122, 90, 66],
      ambient: [136, 104, 58],
      userWaypoint: [150, 96, 42],
      friendWaypoint: [22, 122, 100],
      strong: [190, 100, 30],
      medium: [162, 94, 42],
      soft: [130, 86, 44],
    },
    edgeColors: {
      crossReference: [176, 104, 40],
      theme: [170, 96, 38],
      bridge: [176, 104, 40],
      spoke: [118, 88, 44],
    },
  },
}

// Pitch black is a CSS-level variant — components still carry 'dark', so
// the resolver checks the real attribute for the places it matters (the
// WebGL clear color, fog, and anything else that paints a background).
export function scenePalette(theme: 'dark' | 'light'): ScenePalette {
  if (theme === 'dark' && typeof document !== 'undefined' && document.documentElement.dataset.theme === 'black') {
    return SCENE_PALETTE.black
  }
  return SCENE_PALETTE[theme]
}
