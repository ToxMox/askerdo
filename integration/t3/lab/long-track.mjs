// Same counts as a long track, with synthetic labels and dependencies.
export function longTrack() {
  return {
    id: 'TR-35', name: 'Screens and layouts', goal: 'Check the final layout at every size.',
    total: 281, done: 276, reviewsDone: 18, readySet: [],
    review: { locked: true, planned: null, uncovered: [{ id: 'T-276', name: 'Tighten the compact layout' }] },
    tasks: ['Check keyboard navigation', 'Check small displays', 'Check high contrast', 'Verify the final layout', 'Review the changes']
      .map((name, i) => ({ id: 'T-' + (277 + i), name, review: i === 4, look: i === 1,
        word: { is: 'waiting', on: [i ? 'after T-' + (276 + i) : 'after Q4'] } })),
  };
}
