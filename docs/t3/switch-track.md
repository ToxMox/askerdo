# Starting, picking up and switching tracks

A T3 thread takes up work when the user asks for it in words or presses **Pick up** in the panel (starting and switching tracks in T3). Both go through this PC's local server, so the rules are the same for every provider.

## What the user can say

|The user says|The thread calls `askerdo_connect` with|In a shell|
|-|-|-|
|"What could I pick up?"|`list: true`|`askerdo t3 tracks`|
|"Pick up TR-12"|`track`|`askerdo t3 connect TR-12`|
|"Work on the settings page next"|`find`|`askerdo t3 connect --find "settings page"`|
|"Start a new track for the import page"|`create` with a name and a goal|`askerdo t3 connect --new "Import page" --goal "..."`|
|"Hand this off and go to TR-12"|`track` and `leave`|`askerdo t3 connect TR-12 --leave handoff --focus "..." --state "..."`|

A Claude thread uses the shell, because T3 does not tell its project tools which thread they serve.

- **By name.** Every word has to fit a track's name, or its name, goal and last focus together. One fit is taken. Several, or a partial fit, are listed and the thread asks. Only open tracks of the thread's own project count.
- **A new track** goes to the workstream the thread names, or the project's only one. With several and none named, nothing is created and the answer lists them. An open track with the same name in the project is offered instead.
- **Without the [approval](self-connect.md#rules-it-keeps)** the thread still takes the track and saves on it. AskerDo does not read T3 for it, so the panel misses its agents and context.

## One track at a time

When a thread that has a track is asked to take another, AskerDo parks the first by itself. Its note says which tasks were in hand or ready and which files are not committed. The reply names the parked track and how to pick it up again.

**While agents of the thread still work,** the change waits and is carried out once the last one is done, across restarts too. The other track is checked again then, so nothing is parked for a track that has gone meanwhile. What came of it is told with the thread's next AskerDo answer. A handoff or a park waits the same way ([t3-later.mjs](../../lib/t3-later.mjs)). While a new connection has not read the thread yet, for at most two minutes, nobody can tell whether agents work, so the handoff waits for that too. An agent not heard from for ten minutes counts as gone.

`leave` asks for something else:

|`leave`|What happens|
|-|-|
|`handoff`|Hands the track off with the thread's `focus` and `state`|
|`park`|Parks it with the thread's own `reason`, `focus` or `state`|
|`keep`|Nothing changes, and a change that waits is called off. The user opens a new thread for the other track|

The board saves the handoff and releases the track in one write, or does neither. These are checked first, and each leaves everything as it was:

- The other track is free. One that another thread or session holds is refused with who has it.
- The other track can be picked up here: the PC its handoff names, and a folder that does not hold a different project. Another folder, branch or commit is no obstacle: the start text says what differs.

If the pickup fails after the first track was let go, the answer says both things: where the first track is, and why the second was not taken.

## What the thread starts from

After a pickup the thread gets the track's goal, its handoff and the tasks that can start, once. A thread that asked gets it with the answer. After a press in the panel, the panel sends it as the user's message, which starts the turn. If the message does not go out, **Start** stays on the track until it does. A restart gives nothing again.

The local server keeps this text in memory. If it restarts before the first message, the thread reads the handoff from the board.

## Checks

```pwsh
node integration/t3/ui/pickup-check.mjs <built T3 checkout>
```

The [finish check](../../integration/t3/lab/finish-check.mjs) picks up a track and hands it off in a Claude, a Codex and an Antigravity thread of a private T3. The [connector tests](../../test/t3-connector.test.mjs) cover the switch, the wait for agents and the refusals. The [panel check](../../integration/t3/ui/pickup-check.mjs) covers the button by mouse and keyboard. Whether each live model picks the right call from the user's words is not checked here.
