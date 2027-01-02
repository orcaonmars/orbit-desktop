# A task can change while you’re looking at it

A field report counts a flock twice. A task starts investigating. Halfway through, its owner adds a note from a phone: “Two sightings can have the same count.” What happens if the PC saves a checkpoint just as that note arrives?

## Fleet: save the next instruction

A turn starts with the guidance available at that moment. On completion, Fleet moves only the notes that turn received into its continuing instructions. A note that arrived later stays queued. Clearing the whole queue would lose it; appending the entire queue to every prompt would repeat it. A [test](../test/fleet-steer.test.ts) holds a turn open, inserts a second note, then releases the turn and inspects the next request.

Concurrency also applies to files. A task can use its own [Git worktree](../test/fleet-worktree.test.ts). The cost of isolating two writers is that neither sees the owner’s uncommitted edits.

## Phone steering: check the original folder

A worktree lives outside its source folder. If Pagoda Desktop checked only that new path, the phone could lose access to a project its owner explicitly shared. Sharing the entire worktree directory would expose unrelated projects. Instead, the [phone bridge](../test/bridge-fleet.test.ts) checks the source folder for each copy. Guidance and answers have their own requests, separate from approving an edit.

## Drive: a suggestion can expire

A numbered Windows control can disappear between observation and action. Drive [parses one operation](../test/drive-planner.test.ts), checks the selected target and rechecks the foreground window before dispatch. A dry run stops at the preview. One [test](../test/drive-modes.test.ts) disables Drive while a proposal is pending and verifies that the late proposal sends no input.

## Streaming: a read is not a reply

Network reads can split an emoji across four bytes or interleave arguments for different tools. The [stream tests](../test/provider-stream-edge.test.ts) split UTF-8 characters at every interior byte and deliver the second call’s fragments first. Pagoda decodes across reads and groups fragments by call index. Text can appear immediately; a half-written operation cannot run.
