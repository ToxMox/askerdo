// What the board says of a track a thread had. Nothing when the thread still holds it.
export function trackEnd({ id, state, holder }, session) {
  if (holder) return holder.session === session ? undefined : { reason:'taken', track:id };
  return { reason:state === 'done' ? 'finished' : ['dropped','folded'].includes(state) ? 'dropped'
    : ['waiting','parked'].includes(state) ? 'handed' : 'released', track:id };
}
