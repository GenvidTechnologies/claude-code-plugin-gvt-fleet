# claude-code-plugin-gvt-fleet

The **`gvt-fleet` plugin** for Claude Code. It provides two skills: `/gvt-fleet:coach`, the coach's entry point for the gvt-fleet multi-repo coordinator, and `/gvt-fleet:groom`, which grooms the open issues of the workspace's GitHub projects.

The coach skill reads issues from the managed repositories through the coordinator. It shows the workers that need the coach, each wait once with the worker's whole last message, the Now issues, the untriaged issues of each repository, and how many Next issues each repository has. While workers run, or wait between their turns with their claim held, it keeps a watch on them, so a worker that starts to wait reaches the coach as an event. The watch stops when the user seems away: a whole run passed, no open wait was answered, no new one came and the user wrote nothing. The user's next message starts it again. The coach session is the one channel between the user and a worker: the user answers a worker's question there, and the skill passes the answer on once, in the user's own words. When the user wants to work in a worker's own session, the skill tells the worker so and shows the attach command. For one worker, `show` prints its question, its commits with their diff stat, and its pull requests with their checks, with no attach. It offers a triage pass over the repositories the coach picks. It lists the issues of one class, or moves an issue to another class, when the coach asks. It dispatches an issue to a worker on request, or starts a task worker, a worker with no issue, in a repository the coach names. Before each dispatch, it looks for the links that triage left between the issue and the issues of the running workers or of the other issues named for dispatch: `Relates to` lines, "plan with" or "plan as one change" notes, and a shared parent issue. For a linked group, it dispatches nothing until the coach gives the whole group to one worker or writes an ownership list. The list names the owner of each file, of each part of a shared file, and of each shared item such as the decision record, and goes into the prompt of each worker of the group with a version number. The skill sends a later version to the running workers on the coach's yes, and it replaces every earlier one. When the coach gives no prompt for an issue, the coordinator gives the worker its prompt for one integration branch per worker, which `gvt-fleet dispatch --help` prints: the worker opens a side pull request into its worktree branch for each piece of work, polls it in a background command, and reports each ready one at the end of its last message, which the watch shows. The user merges each side pull request. The worker's poll wakes it at the merge, and when the user tells the coach that a side pull request merged, the skill also sends the worker a message, and, when the coach says that the issue is done, it sends the worker its finish turn. When the issue is done, the worker runs the retro and opens a side pull request with the proposals the user approves, then waits. When the coach asks, the worker does a finish turn: it merges `main`, re-checks the acceptance criteria, lists the follow-ups, checks that the retro is done and opens one final pull request into `main`, which the skill merges on the coach's word, one per repository at a time. A prompt the coach gives is passed as it is, through a file, so it needs no quoting. The overview lists task workers with the issue workers. It wraps up a worker or a task that has finished; a task needs no merged pull request. After every wrap, it reports each branch or worktree that the worker left, and deletes none. After a wrap that passed, it offers to check which of the worker's branches are still on the remote, to file each follow-up that the finish turn listed as an issue, with the coach's yes for each one, and, when `wrap` reports that the merge left the workspace's main checkout behind its remote default branch, to pull it: the skill says by how many commits and names the checkout's branch, and says nothing when the checkout is up to date.

The groom skill works on a whole GitHub project at a time, over every repository that the workspace maps to it. It reads every open issue of the project, groups the issues into road blocks (larger goals with a done-when) with read-only agents, and shows the groups for the user to change. It checks the backlog for duplicates, missing links, issues missing from the project, issues with no road block and untriaged issues. For the untriaged issues of one repository, it starts a triage task through the coach skill's helper after the user's yes. It can also start the grooming of the Next goal, or of the iteration after a promote, as a task worker after the user's yes. It ends with a report. It writes to GitHub only for a batch that the user approves.

The plugin is distributed through the [`claude-code-gvt-marketplace`](https://github.com/GenvidTechnologies/claude-code-gvt-marketplace) catalog (marketplace name `gvt-plugins`).

## Requirements

- Each skill runs only in a session started at the root of a gvt-fleet workspace. It runs the coordinator CLI that the plugin ships, in its `cli/` folder, on the workspace in `${CLAUDE_PROJECT_DIR}`. A machine that runs two fleets runs one coach session per fleet, each started at the root of its own workspace; the skill shows the warning that `check-config` gives when the two workspaces list one repository.
- The plugin depends on the `gvt-dev` plugin. Install `gvt-dev` first.

## Install

```text
/plugin marketplace add https://github.com/GenvidTechnologies/claude-code-gvt-marketplace.git
/plugin install gvt-fleet@gvt-plugins
```

Enable the plugin at user scope.

## Load for development

Clone this repository and start Claude Code with the plugin folder:

```text
claude --plugin-dir <clone>/plugin
```

## Contributing

Read [`CLAUDE.md`](CLAUDE.md) for the layout, the conventions and the validation command.

## License

MIT-0. See [`LICENSE`](LICENSE).
